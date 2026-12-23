"""닥터 쑥쑥 AI 서버 (배포용 경량화).

YOLO 객체 탐지만 담당한다. 병명·근거·대처법 진단은 NestJS 서버가
비전 API로 수행한다.

추론 백엔드:
  - 기본: ONNX Runtime (best_weight.onnx). 모델 세션을 서버 시작 시
    한 번만 만들어 재사용한다. torch가 필요 없다.
  - fallback: ONNX 파일이 없으면 기존 PyTorch 모델을 쓰되, 이 경우에도
    모델은 한 번만 로드해 재사용한다.
    (개발 환경 전용. 배포 requirement.txt에는 torch가 없다.)
  ONNX 파일 생성: python export_onnx.py (torch 필요, 개발 환경에서 실행)

POST /detect (multipart, field=image)
  -> {
       "detections": [{"label", "confidence", "bbox": {xMin,yMin,xMax,yMax}}],
       "annotatedImage": "<bbox 그려진 이미지 base64>",
       "classNames": ["YOLO 클래스명", ...]   # 비전 API 병명 허용 목록
     }
bbox 좌표는 0~1 정규화 값이다.
"""

import base64
import io
import json
import logging
import os
import threading
from pathlib import Path

import numpy as np
from flask import Flask, jsonify, request
from flask_cors import CORS
from PIL import Image, ImageDraw

app = Flask(__name__)
app.logger.setLevel(logging.INFO)

BASE_DIR = Path(__file__).resolve().parent
WEIGHTS_DIR = BASE_DIR / 'object_detection' / 'data' / 'weights'
ONNX_WEIGHTS = WEIGHTS_DIR / 'best_weight.onnx'
PT_WEIGHTS = WEIGHTS_DIR / 'best_weight.pt'
SERVER_URL = os.environ.get('CORS_ORIGIN', 'http://localhost:3000')

IMG_SIZE = 640
STRIDE = 32
CONF_THRES = 0.3
IOU_THRES = 0.45
MAX_DET = 1000

CORS(app, resources={r"/*": {"origins": {SERVER_URL}}})

# 추론은 CPU를 많이 쓰므로 동시 실행을 1건으로 제한한다.
# 나머지 요청은 락에서 대기한다(큐). 동시성을 늘리려면 워커를 늘릴 것.
_infer_lock = threading.Lock()
_load_lock = threading.Lock()
_backend = None  # ('onnx', session, names) | ('torch', model, names)


def _load_backend():
    """모델을 한 번만 로드한다. 서버 시작 시 또는 첫 요청에서 호출된다."""
    global _backend
    if _backend is not None:
        return _backend
    with _load_lock:
        if _backend is not None:
            return _backend
        if ONNX_WEIGHTS.exists():
            import onnxruntime as ort

            session = ort.InferenceSession(
                str(ONNX_WEIGHTS), providers=['CPUExecutionProvider'])
            meta = session.get_modelmeta().custom_metadata_map
            names = json.loads(meta['names'])
            if isinstance(names, dict):
                names = [names[str(i)] for i in range(len(names))]
            _backend = ('onnx', session, names)
            app.logger.info('ONNX 모델 로드 완료: %s', ONNX_WEIGHTS.name)
        else:
            # 개발 환경 fallback: torch가 설치된 경우에만 동작한다.
            import torch

            from object_detection.models.experimental import attempt_load

            model = attempt_load(str(PT_WEIGHTS), device=torch.device('cpu'))
            model.eval()
            names = model.names
            if isinstance(names, dict):
                names = [names[i] for i in sorted(names)]
            _backend = ('torch', model, list(names))
            app.logger.warning(
                'best_weight.onnx가 없어 PyTorch fallback으로 로드했습니다. '
                '배포 전 export_onnx.py로 ONNX를 생성하세요.')
    return _backend


def letterbox(im, new_shape=IMG_SIZE, color=(114, 114, 114)):
    """YOLOv5 letterbox(auto=True): 비율 유지 리사이즈 + stride 배수 패딩.

    im: PIL Image (RGB). 반환: (np.ndarray HWC uint8, ratio, (dw, dh))
    """
    w, h = im.size
    r = min(new_shape / h, new_shape / w)
    new_unpad = int(round(w * r)), int(round(h * r))
    dw, dh = new_shape - new_unpad[0], new_shape - new_unpad[1]
    dw, dh = dw % STRIDE, dh % STRIDE  # minimum rectangle
    dw /= 2
    dh /= 2
    if (w, h) != new_unpad:
        im = im.resize(new_unpad, Image.BILINEAR)
    top, bottom = int(round(dh - 0.1)), int(round(dh + 0.1))
    left, right = int(round(dw - 0.1)), int(round(dw + 0.1))
    canvas = Image.new('RGB', (new_unpad[0] + left + right,
                               new_unpad[1] + top + bottom), color)
    canvas.paste(im, (left, top))
    return np.asarray(canvas), r, (dw, dh)


def nms(boxes, scores, iou_thres=IOU_THRES):
    """클래스별 NMS (torchvision.ops.nms와 같은 규칙). 유지할 인덱스 반환."""
    if len(boxes) == 0:
        return []
    x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
    areas = (x2 - x1) * (y2 - y1)
    order = scores.argsort()[::-1]
    keep = []
    while len(order):
        i = order[0]
        keep.append(i)
        if len(order) == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(x1[i], x1[rest])
        yy1 = np.maximum(y1[i], y1[rest])
        xx2 = np.minimum(x2[i], x2[rest])
        yy2 = np.minimum(y2[i], y2[rest])
        inter = np.maximum(0.0, xx2 - xx1) * np.maximum(0.0, yy2 - yy1)
        iou = inter / (areas[i] + areas[rest] - inter)
        order = rest[iou <= iou_thres]
    return keep


def postprocess(pred, ratio, pad, orig_w, orig_h, names):
    """모델 출력 (anchors, 5+nc) -> detections 목록 (정규화 bbox)."""
    pred = pred[pred[:, 4] > CONF_THRES]
    if len(pred) == 0:
        return []
    pred = pred.copy()
    pred[:, 5:] *= pred[:, 4:5]  # conf = obj_conf * cls_conf
    cls = pred[:, 5:].argmax(axis=1)
    conf = pred[np.arange(len(pred)), 5 + cls]
    keep_mask = conf > CONF_THRES
    pred, cls, conf = pred[keep_mask], cls[keep_mask], conf[keep_mask]
    if len(pred) == 0:
        return []
    # xywh(center) -> xyxy, letterbox 좌표계
    boxes = np.empty((len(pred), 4), dtype=np.float64)
    boxes[:, 0] = pred[:, 0] - pred[:, 2] / 2
    boxes[:, 1] = pred[:, 1] - pred[:, 3] / 2
    boxes[:, 2] = pred[:, 0] + pred[:, 2] / 2
    boxes[:, 3] = pred[:, 1] + pred[:, 3] / 2
    # 클래스별 NMS: 클래스 오프셋을 더해 한 번에 처리
    offset = cls.astype(np.float64)[:, None] * 7680
    keep = nms(boxes + offset, conf)[:MAX_DET]
    detections = []
    for i in keep:
        x1, y1, x2, y2 = boxes[i]
        # letterbox 좌표 -> 원본 좌표
        x1 = (x1 - pad[0]) / ratio
        x2 = (x2 - pad[0]) / ratio
        y1 = (y1 - pad[1]) / ratio
        y2 = (y2 - pad[1]) / ratio
        detections.append({
            'label': names[int(cls[i])] if int(cls[i]) < len(names) else str(int(cls[i])),
            'confidence': float(conf[i]),
            'bbox': {
                'xMin': float(min(max(x1 / orig_w, 0.0), 1.0)),
                'yMin': float(min(max(y1 / orig_h, 0.0), 1.0)),
                'xMax': float(min(max(x2 / orig_w, 0.0), 1.0)),
                'yMax': float(min(max(y2 / orig_h, 0.0), 1.0)),
            },
        })
    return detections


def run_inference(image):
    """PIL Image -> (detections, classNames). 모델은 재사용한다."""
    kind, model, names = _load_backend()
    orig_w, orig_h = image.size
    im, ratio, pad = letterbox(image)
    arr = np.ascontiguousarray(im.transpose(2, 0, 1), dtype=np.float32) / 255.0
    with _infer_lock:
        if kind == 'onnx':
            pred = model.run(None, {'images': arr[None]})[0][0]
        else:
            import torch

            with torch.no_grad():
                pred = model(torch.from_numpy(arr)[None])[0][0].numpy()
    return postprocess(pred, ratio, pad, orig_w, orig_h, names), names


def annotate(image, detections):
    """bbox를 그린 JPEG base64를 만든다."""
    canvas = image.copy()
    draw = ImageDraw.Draw(canvas)
    w, h = canvas.size
    for det in detections:
        b = det['bbox']
        draw.rectangle(
            [b['xMin'] * w, b['yMin'] * h, b['xMax'] * w, b['yMax'] * h],
            outline=(255, 0, 0), width=3)
    buf = io.BytesIO()
    canvas.save(buf, format='JPEG')
    return base64.b64encode(buf.getvalue()).decode()


@app.route('/detect', methods=['POST'])
def detect_image():
    if 'image' not in request.files or request.files['image'].filename == '':
        return jsonify({'error': 'No image provided'}), 400

    try:
        image = Image.open(request.files['image'].stream).convert('RGB')
        image.load()
    except Exception:
        return jsonify({'error': 'Invalid image'}), 400

    detections, names = run_inference(image)
    return jsonify({
        'detections': detections,
        'annotatedImage': annotate(image, detections),
        'classNames': names,
    })


@app.route('/health', methods=['GET'])
def health():
    return jsonify({
        'status': 'ok',
        'backend': _backend[0] if _backend else None,
        'onnx': ONNX_WEIGHTS.exists(),
        'weights': PT_WEIGHTS.exists(),
    })


if __name__ == '__main__':
    _load_backend()  # 서버 시작 시 한 번만 로드 (첫 요청 지연 방지)
    app.run(host='127.0.0.1', port=int(os.environ.get('AI_PORT', 5000)),
            threaded=True)
