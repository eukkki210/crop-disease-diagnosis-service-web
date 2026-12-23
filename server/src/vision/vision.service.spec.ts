import { buildFallbackDiagnosis } from '../diagnosis/diagnosis.service';
import { VisionService } from './vision.service';
import {
  VisionHttpError,
  VisionProvider,
  VisionRequest,
} from './vision.types';

const request: VisionRequest = {
  imageBase64: 'aGVsbG8=',
  mimeType: 'image/jpeg',
  detections: [
    {
      label: 'Leaf Mold',
      confidence: 0.9,
      bbox: { xMin: 0.1, yMin: 0.1, xMax: 0.5, yMax: 0.5 },
    },
  ],
  allowedDiseases: ['Leaf Mold', 'Powdry Mildew'],
};

const validDiagnosis = {
  diseaseName: 'Leaf Mold',
  diseaseCode: null,
  confidence: 0.85,
  agreesWithYolo: true,
  evidence: ['잎 뒷면에 갈색 곰팡이가 보입니다.'],
  treatment: { immediate: ['모델이 지어낸 약제 X를 뿌리세요.'], prevention: [] },
  status: 'CONFIRMED',
};

function fakeProvider(
  name: string,
  impl: VisionProvider['diagnose'],
  configured = true,
): VisionProvider {
  return {
    name,
    modelVersion: `${name}-model`,
    isConfigured: () => configured,
    diagnose: impl,
  };
}

describe('VisionService', () => {
  it('키가 없으면 null을 반환해 fallback으로 넘긴다', async () => {
    const service = new VisionService([
      fakeProvider('openai', jest.fn(), false),
      fakeProvider('gemini', jest.fn(), false),
    ]);
    await expect(service.diagnose(request)).resolves.toBeNull();
  });

  it('정상 응답을 반환하고 대처법은 정적 데이터로 교체한다', async () => {
    const service = new VisionService([
      fakeProvider('openai', jest.fn().mockResolvedValue(validDiagnosis)),
    ]);
    const outcome = await service.diagnose(request);
    expect(outcome?.modelVersion).toBe('openai-model');
    expect(outcome?.diagnosis.diseaseName).toBe('잎곰팡이병');
    expect(outcome?.diagnosis.treatment.immediate).toEqual([
      '병든 잎을 신속히 제거합니다.',
    ]);
  });

  it('신뢰도가 임계값 미만이면 UNCERTAIN으로 낮춘다', async () => {
    const service = new VisionService([
      fakeProvider(
        'openai',
        jest.fn().mockResolvedValue({ ...validDiagnosis, confidence: 0.4 }),
      ),
    ]);
    const outcome = await service.diagnose(request);
    expect(outcome?.diagnosis.status).toBe('UNCERTAIN');
  });

  it('스키마 위반 시 1회 재요청한다', async () => {
    const diagnose = jest
      .fn()
      .mockResolvedValueOnce({ ...validDiagnosis, diseaseName: '없는병' })
      .mockResolvedValueOnce(validDiagnosis);
    const service = new VisionService([fakeProvider('openai', diagnose)]);
    const outcome = await service.diagnose(request);
    expect(diagnose).toHaveBeenCalledTimes(2);
    expect(outcome?.diagnosis.diseaseName).toBe('잎곰팡이병');
  });

  it('429는 재시도하고, 계속 실패하면 다음 프로바이더로 넘어간다', async () => {
    jest.useFakeTimers();
    const openai = jest
      .fn()
      .mockRejectedValue(new VisionHttpError(429, 'rate limited'));
    const gemini = jest.fn().mockResolvedValue(validDiagnosis);
    const service = new VisionService([
      fakeProvider('openai', openai),
      fakeProvider('gemini', gemini),
    ]);
    const promise = service.diagnose(request);
    await jest.runAllTimersAsync();
    const outcome = await promise;
    jest.useRealTimers();
    expect(openai).toHaveBeenCalledTimes(3); // 최초 + 재시도 2회
    expect(outcome?.modelVersion).toBe('gemini-model');
  });

  it('400은 재시도하지 않는다', async () => {
    const diagnose = jest
      .fn()
      .mockRejectedValue(new VisionHttpError(400, 'bad request'));
    const service = new VisionService([fakeProvider('openai', diagnose)]);
    await expect(service.diagnose(request)).resolves.toBeNull();
    expect(diagnose).toHaveBeenCalledTimes(1);
  });
});

describe('buildFallbackDiagnosis', () => {
  it('탐지 결과가 있으면 최상위 라벨과 정적 대처법을 쓴다', () => {
    const diagnosis = buildFallbackDiagnosis(request.detections);
    expect(diagnosis.diseaseName).toBe('잎곰팡이병');
    expect(diagnosis.status).toBe('UNCERTAIN');
    expect(diagnosis.treatment.immediate).toEqual([
      '병든 잎을 신속히 제거합니다.',
    ]);
  });

  it('탐지가 없으면 판단 불가', () => {
    const diagnosis = buildFallbackDiagnosis([]);
    expect(diagnosis.diseaseName).toBe('판단 불가');
    expect(diagnosis.confidence).toBe(0);
  });
});
