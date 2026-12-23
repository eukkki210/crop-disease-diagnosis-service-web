"""닥터 쑥쑥 AI 서버 (2단계).

TensorFlow 캡셔닝을 제거하고 YOLO 객체 탐지만 담당한다.
병명·근거·대처법 진단은 NestJS 서버가 비전 API로 수행한다.

POST /detect (multipart, field=image)
  -> {
       "detections": [{"label", "confidence", "bbox": {xMin,yMin,xMax,yMax}}],
       "annotatedImage": "<bbox 그려진 이미지 base64>",
       "classNames": ["YOLO 클래스명", ...]   # 비전 API 병명 허용 목록
     }
bbox 좌표는 0~1 정규화 값이다.
"""

import base64
import logging
import os
import tempfile
from pathlib import Path

from flask import Flask, jsonify, request
from flask_cors import CORS

import object_detection.detect as od

app = Flask(__name__)
app.logger.setLevel(logging.INFO)

BASE_DIR = Path(__file__).resolve().parent
WEIGHTS = BASE_DIR / 'object_detection' / 'data' / 'weights' / 'best_weight.pt'
DATA_YAML = BASE_DIR / 'object_detection' / 'data' / 'coco128.yaml'
SERVER_URL = os.environ.get('CORS_ORIGIN', 'http://localhost:3000')

CORS(app, resources={r"/*": {"origins": {SERVER_URL}}})

_class_names = None


def class_names():
    """체크포인트에서 YOLO 클래스명을 한 번만 읽어 캐시한다."""
    global _class_names
    if _class_names is None:
        import torch

        # 직접 학습시킨 가중치 파일이다. weights_only=False가 필요해
        # 신뢰할 수 있는 파일만 이 경로에 둔다.
        ckpt = torch.load(WEIGHTS, map_location='cpu', weights_only=False)
        model = ckpt['model'] if isinstance(ckpt, dict) else ckpt
        names = model.names
        if isinstance(names, dict):
            _class_names = [names[i] for i in sorted(names)]
        else:
            _class_names = list(names)
    return _class_names


def parse_labels(label_file, names):
    """YOLO save-txt 결과(cls cx cy w h conf, 정규화)를 detections로 변환한다."""
    detections = []
    if not label_file.exists():
        return detections
    for line in label_file.read_text().strip().splitlines():
        parts = line.split()
        if len(parts) < 5:
            continue
        cls, cx, cy, w, h = int(float(parts[0])), *map(float, parts[1:5])
        conf = float(parts[5]) if len(parts) > 5 else 0.0
        detections.append({
            'label': names[cls] if 0 <= cls < len(names) else str(cls),
            'confidence': conf,
            'bbox': {
                'xMin': max(0.0, cx - w / 2),
                'yMin': max(0.0, cy - h / 2),
                'xMax': min(1.0, cx + w / 2),
                'yMax': min(1.0, cy + h / 2),
            },
        })
    return detections


@app.route('/detect', methods=['POST'])
def detect_image():
    if 'image' not in request.files or request.files['image'].filename == '':
        return jsonify({'error': 'No image provided'}), 400

    image = request.files['image']
    suffix = Path(image.filename).suffix.lower() or '.jpg'
    if suffix not in {'.jpg', '.jpeg', '.png', '.bmp', '.webp'}:
        suffix = '.jpg'

    # 요청별 임시 디렉터리 사용: 기존 sample.jpg 고정 파일 덮어쓰기 동시성 버그 수정
    with tempfile.TemporaryDirectory() as tmp:
        tmp_dir = Path(tmp)
        source = tmp_dir / f'input{suffix}'
        image.save(source)

        od.run(
            weights=str(WEIGHTS),
            source=str(source),
            data=str(DATA_YAML),
            project=str(tmp_dir / 'runs'),
            name='exp',
            exist_ok=True,
            save_txt=True,
            save_conf=True,
            line_thickness=3,
        )

        exp_dir = tmp_dir / 'runs' / 'exp'
        names = class_names()
        detections = parse_labels(exp_dir / 'labels' / 'input.txt', names)

        annotated = exp_dir / source.name
        annotated_b64 = None
        if annotated.exists():
            annotated_b64 = base64.b64encode(annotated.read_bytes()).decode()

        return jsonify({
            'detections': detections,
            'annotatedImage': annotated_b64,
            'classNames': names,
        })


@app.route('/health', methods=['GET'])
def health():
    return jsonify({'status': 'ok', 'weights': WEIGHTS.exists()})


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=int(os.environ.get('AI_PORT', 5000)))
