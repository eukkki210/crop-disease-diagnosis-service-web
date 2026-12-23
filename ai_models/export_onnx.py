"""best_weight.pt -> best_weight.onnx 변환 (개발 환경 전용, torch 필요).

사용법:
  pip install -r requirements-export.txt
  python export_onnx.py

생성된 ONNX(약 80MB, FP32)는 바이너리라 git에 넣지 않는다.
배포 서버에는 파일만 따로 복사하거나, 빌드 단계에서 이 스크립트를 실행한다.
클래스명은 ONNX 메타데이터(names)에 넣어 app.py가 읽는다.
"""

import json
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))
sys.path.insert(0, str(BASE_DIR / 'object_detection'))

import onnx
import torch

from object_detection.models.experimental import attempt_load

WEIGHTS = BASE_DIR / 'object_detection' / 'data' / 'weights' / 'best_weight.pt'
OUT = WEIGHTS.with_suffix('.onnx')


def main():
    model = attempt_load(str(WEIGHTS), device=torch.device('cpu'))
    model.eval()
    for m in model.modules():
        if type(m).__name__ == 'Detect':
            m.export = True
    dummy = torch.zeros(1, 3, 640, 640)
    torch.onnx.export(
        model, dummy, str(OUT),
        input_names=['images'], output_names=['output'],
        dynamic_axes={'images': {0: 'batch', 2: 'height', 3: 'width'},
                      'output': {0: 'batch', 1: 'anchors'}},
        opset_version=12, do_constant_folding=True, dynamo=False)
    proto = onnx.load(str(OUT))
    for key, value in [('names', json.dumps(model.names)), ('stride', '32')]:
        prop = proto.metadata_props.add()
        prop.key, prop.value = key, value
    onnx.save(proto, str(OUT))
    print(f'{OUT} ({OUT.stat().st_size / 1e6:.1f}MB) 생성 완료')


if __name__ == '__main__':
    main()
