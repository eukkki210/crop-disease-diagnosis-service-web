import { Injectable, Logger } from '@nestjs/common';
import { DISEASE_STATIC_DATA, toKoreanDiseaseName } from './disease-data';
import {
  Diagnosis,
  VisionHttpError,
  VisionProvider,
  VisionRequest,
  VisionSchemaError,
  validateDiagnosis,
} from './vision.types';

export interface VisionOutcome {
  diagnosis: Diagnosis;
  modelVersion: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

@Injectable()
export class VisionService {
  private readonly logger = new Logger(VisionService.name);
  private readonly timeoutMs = Number(process.env.VISION_TIMEOUT_MS ?? 15000);
  private readonly maxRetries = Number(process.env.VISION_MAX_RETRIES ?? 2);
  private readonly confidenceThreshold = Number(
    process.env.VISION_CONFIDENCE_THRESHOLD ?? 0.6,
  );

  constructor(private readonly providers: VisionProvider[]) {}

  /** VISION_PROVIDER로 지정한 프로바이더를 먼저, 나머지를 대체로 시도한다. 키 없는 프로바이더는 건너뛴다. */
  private orderedProviders(): VisionProvider[] {
    const preferred = process.env.VISION_PROVIDER ?? 'openai';
    return [...this.providers]
      .filter((p) => p.isConfigured())
      .sort((a, b) =>
        a.name === preferred ? -1 : b.name === preferred ? 1 : 0,
      );
  }

  /**
   * 비전 진단. 모든 프로바이더가 실패하거나 키가 없으면 null을 반환해
   * 호출 측이 YOLO fallback으로 처리하게 한다.
   * 재시도: 429/5xx/네트워크 오류만 최대 maxRetries회 지수 백오프,
   * 스키마 위반은 1회 재요청 후 다음 프로바이더로 넘어간다.
   */
  async diagnose(request: VisionRequest): Promise<VisionOutcome | null> {
    for (const provider of this.orderedProviders()) {
      let schemaRetried = false;
      let attempt = 0;
      for (;;) {
        try {
          const raw = await provider.diagnose(request, this.timeoutMs);
          const diagnosis = validateDiagnosis(raw, request.allowedDiseases);
          return {
            diagnosis: this.postProcess(diagnosis),
            modelVersion: provider.modelVersion,
          };
        } catch (error) {
          if (error instanceof VisionSchemaError) {
            if (!schemaRetried) {
              schemaRetried = true;
              this.logger.warn(
                `${provider.name} 스키마 위반, 1회 재요청: ${error.message}`,
              );
              continue;
            }
            this.logger.warn(`${provider.name} 스키마 위반 반복, 포기`);
            break;
          }
          const retryable =
            error instanceof VisionHttpError
              ? error.status === 429 || error.status >= 500
              : true; // 네트워크/타임아웃
          if (retryable && attempt < this.maxRetries) {
            attempt += 1;
            await sleep(1000 * 2 ** (attempt - 1));
            continue;
          }
          this.logger.warn(
            `${provider.name} 비전 호출 실패: ${(error as Error).message}`,
          );
          break;
        }
      }
    }
    return null;
  }

  private postProcess(diagnosis: Diagnosis): Diagnosis {
    const result = {
      ...diagnosis,
      diseaseName: toKoreanDiseaseName(diagnosis.diseaseName),
    };
    // 신뢰도가 임계값 미만이면 확정하지 않는다.
    if (
      result.status === 'CONFIRMED' &&
      result.confidence < this.confidenceThreshold
    ) {
      result.status = 'UNCERTAIN';
    }
    // 대처법은 검증된 정적 데이터가 있으면 그것으로 교체한다(모델 텍스트 미사용).
    const staticData = DISEASE_STATIC_DATA[result.diseaseName];
    if (staticData) {
      result.treatment = staticData.treatment;
    }
    return result;
  }
}
