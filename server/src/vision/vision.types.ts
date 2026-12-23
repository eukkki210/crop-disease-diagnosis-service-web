export interface Detection {
  label: string;
  confidence: number;
  bbox: { xMin: number; yMin: number; xMax: number; yMax: number };
}

export type DiagnosisStatus = 'CONFIRMED' | 'UNCERTAIN' | 'NOT_PLANT';

export interface Diagnosis {
  diseaseName: string;
  diseaseCode: string | null;
  confidence: number;
  agreesWithYolo: boolean;
  evidence: string[];
  treatment: { immediate: string[]; prevention: string[] };
  status: DiagnosisStatus;
}

export interface VisionRequest {
  imageBase64: string;
  mimeType: string;
  detections: Detection[];
  allowedDiseases: string[];
}

export interface VisionProvider {
  readonly name: string;
  readonly modelVersion: string;
  isConfigured(): boolean;
  diagnose(request: VisionRequest, timeoutMs: number): Promise<unknown>;
}

export class VisionHttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'VisionHttpError';
  }
}

export class VisionSchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VisionSchemaError';
  }
}

export const UNKNOWN_DISEASE = '판단 불가';

/** 비전 API에 강제할 strict JSON Schema. 병명 enum은 허용 목록으로 동적 구성한다. */
export function buildDiagnosisJsonSchema(allowedDiseases: string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'diseaseName',
      'diseaseCode',
      'confidence',
      'agreesWithYolo',
      'evidence',
      'treatment',
      'status',
    ],
    properties: {
      diseaseName: { type: 'string', enum: [...allowedDiseases, UNKNOWN_DISEASE] },
      diseaseCode: { type: ['string', 'null'] },
      confidence: { type: 'number', minimum: 0, maximum: 1 },
      agreesWithYolo: { type: 'boolean' },
      evidence: { type: 'array', items: { type: 'string' } },
      treatment: {
        type: 'object',
        additionalProperties: false,
        required: ['immediate', 'prevention'],
        properties: {
          immediate: { type: 'array', items: { type: 'string' } },
          prevention: { type: 'array', items: { type: 'string' } },
        },
      },
      status: { type: 'string', enum: ['CONFIRMED', 'UNCERTAIN', 'NOT_PLANT'] },
    },
  };
}

export function buildVisionPrompt(request: VisionRequest): string {
  const hints = request.detections.length
    ? request.detections
        .map((d) => `- ${d.label} (신뢰도 ${d.confidence.toFixed(2)})`)
        .join('\n')
    : '- (YOLO 탐지 없음)';
  return [
    '당신은 작물 질병 진단 전문가입니다. 첨부된 작물 이미지를 보고 진단하세요.',
    'YOLO 객체 탐지 결과는 참고 힌트일 뿐입니다. 이미지와 다르면 agreesWithYolo를 false로 하고 그 이유를 evidence에 적으세요.',
    `diseaseName은 반드시 다음 허용 목록 중 하나 또는 "${UNKNOWN_DISEASE}"여야 합니다: ${request.allowedDiseases.join(', ') || '(없음)'}`,
    '확신이 없으면 status를 UNCERTAIN으로, 식물이 아니면 NOT_PLANT로 하세요.',
    '농약 제품명을 지어내지 마세요. treatment에는 일반적인 조치만 적으세요.',
    '모든 텍스트는 한국어로 작성하세요.',
    '',
    'YOLO 탐지 결과:',
    hints,
  ].join('\n');
}

/** 프로바이더 응답이 스키마를 지키는지 검증한다. 위반 시 VisionSchemaError. */
export function validateDiagnosis(
  raw: unknown,
  allowedDiseases: string[],
): Diagnosis {
  const fail = (msg: string): never => {
    throw new VisionSchemaError(msg);
  };
  if (typeof raw !== 'object' || raw === null) fail('응답이 객체가 아님');
  const r = raw as Record<string, unknown>;
  const allowed = new Set([...allowedDiseases, UNKNOWN_DISEASE]);
  if (typeof r.diseaseName !== 'string' || !allowed.has(r.diseaseName)) {
    fail(`허용 목록 밖의 병명: ${String(r.diseaseName)}`);
  }
  if (r.diseaseCode !== null && typeof r.diseaseCode !== 'string') {
    fail('diseaseCode 형식 오류');
  }
  if (
    typeof r.confidence !== 'number' ||
    r.confidence < 0 ||
    r.confidence > 1
  ) {
    fail('confidence 범위 오류');
  }
  if (typeof r.agreesWithYolo !== 'boolean') fail('agreesWithYolo 형식 오류');
  const stringArray = (v: unknown): v is string[] =>
    Array.isArray(v) && v.every((x) => typeof x === 'string');
  if (!stringArray(r.evidence)) fail('evidence 형식 오류');
  const t = r.treatment as Record<string, unknown> | null;
  if (
    typeof t !== 'object' ||
    t === null ||
    !stringArray(t.immediate) ||
    !stringArray(t.prevention)
  ) {
    fail('treatment 형식 오류');
  }
  if (!['CONFIRMED', 'UNCERTAIN', 'NOT_PLANT'].includes(r.status as string)) {
    fail('status 형식 오류');
  }
  return {
    diseaseName: r.diseaseName as string,
    diseaseCode: r.diseaseCode as string | null,
    confidence: r.confidence as number,
    agreesWithYolo: r.agreesWithYolo as boolean,
    evidence: r.evidence as string[],
    treatment: {
      immediate: (t as Record<string, unknown>).immediate as string[],
      prevention: (t as Record<string, unknown>).prevention as string[],
    },
    status: r.status as DiagnosisStatus,
  };
}
