import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import { join } from 'path';
import {
  DISEASE_STATIC_DATA,
  GENERIC_TREATMENT,
  toKoreanDiseaseName,
} from '../vision/disease-data';
import { VisionService } from '../vision/vision.service';
import {
  Detection,
  Diagnosis,
  UNKNOWN_DISEASE,
} from '../vision/vision.types';

export interface DiagnosisResponse {
  detections: Detection[];
  /** YOLO bbox가 그려진 이미지(base64). 탐지 실패 시 null. */
  annotatedImage: string | null;
  diagnosis: Diagnosis;
  source: 'VISION' | 'YOLO_FALLBACK';
  modelVersion: string | null;
  latencyMs: number;
}

interface DetectResponse {
  detections: Detection[];
  annotatedImage: string | null;
  classNames: string[];
}

/** 비전 API를 못 쓸 때 YOLO 결과 + 정적 설명으로 만드는 fallback 진단. */
export function buildFallbackDiagnosis(detections: Detection[]): Diagnosis {
  const top = [...detections].sort((a, b) => b.confidence - a.confidence)[0];
  if (!top) {
    return {
      diseaseName: UNKNOWN_DISEASE,
      diseaseCode: null,
      confidence: 0,
      agreesWithYolo: true,
      evidence: ['YOLO 모델이 병변 부위를 탐지하지 못했습니다.'],
      treatment: GENERIC_TREATMENT,
      status: 'UNCERTAIN',
    };
  }
  const diseaseName = toKoreanDiseaseName(top.label);
  const staticData = DISEASE_STATIC_DATA[diseaseName];
  return {
    diseaseName,
    diseaseCode: null,
    confidence: top.confidence,
    agreesWithYolo: true,
    evidence: [
      staticData?.description ??
        `YOLO 모델이 '${top.label}' 부위를 탐지했습니다. 비전 진단을 사용할 수 없어 정적 설명으로 대체합니다.`,
    ],
    treatment: staticData?.treatment ?? GENERIC_TREATMENT,
    status: 'UNCERTAIN',
  };
}

@Injectable()
export class DiagnosisService {
  private readonly logger = new Logger(DiagnosisService.name);
  private readonly aiServerUrl =
    process.env.AI_SERVER_URL ?? 'http://127.0.0.1:5000';

  constructor(private readonly visionService: VisionService) {}

  getClientIndexHtml(): string {
    const reactAppPath = join(
      __dirname,
      '..',
      '..',
      '..',
      'client/build',
      'index.html',
    );
    return fs.readFileSync(reactAppPath, 'utf8');
  }

  async diagnoseImage(
    file: Express.Multer.File,
  ): Promise<DiagnosisResponse | { error: string }> {
    const startedAt = Date.now();
    try {
      const detect = await this.detect(file);
      const vision = await this.visionService.diagnose({
        imageBase64: file.buffer.toString('base64'),
        mimeType: file.mimetype || 'image/jpeg',
        detections: detect.detections,
        allowedDiseases: detect.classNames,
      });
      if (vision) {
        return {
          detections: detect.detections,
          annotatedImage: detect.annotatedImage,
          diagnosis: vision.diagnosis,
          source: 'VISION',
          modelVersion: vision.modelVersion,
          latencyMs: Date.now() - startedAt,
        };
      }
      return {
        detections: detect.detections,
        annotatedImage: detect.annotatedImage,
        diagnosis: buildFallbackDiagnosis(detect.detections),
        source: 'YOLO_FALLBACK',
        modelVersion: null,
        latencyMs: Date.now() - startedAt,
      };
    } catch (error) {
      this.logger.error('이미지 진단 중 오류 발생', error);
      return { error: '이미지 진단 중 오류 발생' };
    }
  }

  private async detect(file: Express.Multer.File): Promise<DetectResponse> {
    const blob = new Blob([Buffer.from(file.buffer)], {
      type: file.mimetype || 'image/jpeg',
    });
    const formData = new FormData();
    formData.append('image', blob, file.originalname);
    const res = await axios.post<DetectResponse>(
      `${this.aiServerUrl}/detect`,
      formData,
      { headers: { 'Content-Type': 'multipart/form-data' } },
    );
    return {
      detections: res.data.detections ?? [],
      annotatedImage: res.data.annotatedImage ?? null,
      classNames: res.data.classNames ?? [],
    };
  }
}
