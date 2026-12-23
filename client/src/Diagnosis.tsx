import React, { useState, ChangeEvent } from 'react';
import axios from 'axios';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { faFileImage, faCamera, faStethoscope } from '@fortawesome/free-solid-svg-icons';
import './Diagnosis.css';
import { Link } from 'react-router-dom';

interface Detection {
    label: string;
    confidence: number;
    bbox: { xMin: number; yMin: number; xMax: number; yMax: number };
}

interface DiagnosisResult {
    detections: Detection[];
    annotatedImage: string | null;
    diagnosis: {
        diseaseName: string;
        diseaseCode: string | null;
        confidence: number;
        agreesWithYolo: boolean;
        evidence: string[];
        treatment: { immediate: string[]; prevention: string[] };
        status: 'CONFIRMED' | 'UNCERTAIN' | 'NOT_PLANT';
    };
    source: 'VISION' | 'YOLO_FALLBACK';
    modelVersion: string | null;
    latencyMs: number;
}

const STATUS_LABEL: Record<DiagnosisResult['diagnosis']['status'], string> = {
    CONFIRMED: '확정 진단',
    UNCERTAIN: '의심 단계 (재촬영·전문가 상담 권장)',
    NOT_PLANT: '식물 사진이 아닌 것 같습니다',
};

const Diagnosis = () => {
    const [selectedImage, setSelectedImage] = useState<File | null>(null);
    const [diagnosisResult, setDiagnosisResult] = useState<DiagnosisResult | null>(null);
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [isDiagnosing, setIsDiagnosing] = useState(false);
    const [isDiagnosisCompleted, setIsDiagnosisCompleted] = useState(false);

    const handleImageSelect = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files && event.target.files[0];
        if (file) {
            setSelectedImage(file);
        }
    };

    const handleDiagnose = () => {
        if (!selectedImage) {
            return;
        }

        setIsDiagnosing(true);
        setErrorMessage(null);
        setDiagnosisResult(null);

        const formData = new FormData();
        formData.append('image', selectedImage);

        axios.post<DiagnosisResult>('diagnosis/upload', formData)
            .then((res) => {
                setDiagnosisResult(res.data);
                setIsDiagnosing(false);
                setIsDiagnosisCompleted(true);
            })
            .catch((error) => {
                console.error('진단 요청 중 오류 발생:', error);
                setIsDiagnosing(false);
                setErrorMessage('진단 중 오류가 발생했습니다...');
                setIsDiagnosisCompleted(true);
            });
    };

    const handleRediagnose = () => {
        setSelectedImage(null);
        setIsDiagnosisCompleted(false);
        setDiagnosisResult(null);
        setErrorMessage(null);
    };

    const diagnosis = diagnosisResult?.diagnosis;

    return (
        <div className="diagnosis">
            {isDiagnosisCompleted ? (
                <div className="diagnosis-result">
                    {errorMessage || !diagnosis ? (
                        <p>{errorMessage ?? '진단 결과를 받지 못했습니다.'}</p>
                    ) : (
                        <>
                            <h1>진찰 결과: {diagnosis.diseaseName}</h1>
                            <p>
                                {STATUS_LABEL[diagnosis.status]} · 신뢰도{' '}
                                {Math.round(diagnosis.confidence * 100)}%
                                {diagnosisResult.source === 'YOLO_FALLBACK' &&
                                    ' · 비전 진단 미사용 (YOLO 결과 기준)'}
                            </p>
                            {diagnosis.evidence.length > 0 && (
                                <>
                                    <h2>진단 근거</h2>
                                    <ul>
                                        {diagnosis.evidence.map((item, index) => (
                                            <li key={index}>{item}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {diagnosis.treatment.immediate.length > 0 && (
                                <>
                                    <h2>즉시 조치</h2>
                                    <ul>
                                        {diagnosis.treatment.immediate.map((item, index) => (
                                            <li key={index}>{item}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            {diagnosis.treatment.prevention.length > 0 && (
                                <>
                                    <h2>예방</h2>
                                    <ul>
                                        {diagnosis.treatment.prevention.map((item, index) => (
                                            <li key={index}>{item}</li>
                                        ))}
                                    </ul>
                                </>
                            )}
                            <Link to={`/disease/${encodeURIComponent(diagnosis.diseaseName)}`}>
                                질병 자세히 알아보기
                            </Link>
                            {diagnosisResult.annotatedImage && (
                                <img
                                    src={`data:image/jpeg;base64,${diagnosisResult.annotatedImage}`}
                                    alt="Detected Crop"
                                />
                            )}
                            <p>※ 이미지에 테두리 상자가 쳐져 있는 것은 환부를 표시합니다</p>
                        </>
                    )}
                    <button onClick={handleRediagnose} className="rediagnose-button">다시 진단하기</button>
                </div>
            ) : isDiagnosing ? (
                <div className="diagnosis-loading">
                    진찰 중...
                </div>
            ) : (
                <div className="select-container">
                    <h2>진찰 받을 식물 사진을 선택해주세요</h2>
                    <div className="image-container">
                        {selectedImage && <img src={URL.createObjectURL(selectedImage)} alt="Selected" />}
                    </div>
                    <div className="button-container">
                        <input type="file" accept="image/*" onChange={handleImageSelect} id="file-input" hidden />
                        <label htmlFor="file-input">
                            <FontAwesomeIcon icon={faFileImage} size="3x" title="파일 선택" />
                        </label>
                        <button title="직접 사진 찍기">
                            <FontAwesomeIcon icon={faCamera} size="3x" />
                        </button>
                        {selectedImage && (
                            <>
                                <button onClick={handleDiagnose} title="진찰 받기">
                                    <FontAwesomeIcon icon={faStethoscope} size="3x" />
                                </button>
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export default Diagnosis;
