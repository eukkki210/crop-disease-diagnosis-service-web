import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as fs from 'fs';
import { join } from 'path';

@Injectable()
export class DiagnosisService {
  private readonly logger = new Logger(DiagnosisService.name);
  private readonly aiServerUrl =
    process.env.AI_SERVER_URL ?? 'http://127.0.0.1:5000';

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

  async diagnoseImage(file: Express.Multer.File) {
    try {
      const buffer = Buffer.from(file.buffer);
      const blob = new Blob([buffer], { type: 'image/jpeg' });

      const formData = new FormData();
      formData.append('image', blob, file.originalname);

      const res = await axios.post(`${this.aiServerUrl}/upload`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      return res.data;
    } catch (error) {
      this.logger.error('이미지 업로드 중 오류 발생', error);
      return { error: '이미지 업로드 중 오류 발생' };
    }
  }
}
