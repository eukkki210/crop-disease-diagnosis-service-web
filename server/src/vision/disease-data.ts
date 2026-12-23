/**
 * 검증된 정적 질병 데이터.
 * 농약·대처법은 비전 모델 텍스트가 아니라 여기서 가져온다.
 * 출처: 기존 클라이언트 DiseaseInfo.tsx의 질병 정보(잎곰팡이병, 고추흰가루병)를 서버로 옮긴 것.
 * YOLO 클래스명이 이 키와 일치하는 질병만 정적 대처법으로 교체되고,
 * 나머지는 모델의 일반 조치 + 전문가 상담 안내를 쓴다.
 */
export interface DiseaseStaticData {
  description: string;
  treatment: { immediate: string[]; prevention: string[] };
}

export const DISEASE_STATIC_DATA: Record<string, DiseaseStaticData> = {
  잎곰팡이병: {
    description:
      '잎에 흰색·담회색 반점으로 시작해 황갈색 병반으로 확대되며, 잎 뒷면에 갈색 곰팡이가 융단처럼 밀생합니다. 아래 잎 피해가 크고 심하면 아랫잎 전체가 누렇게 말라 죽습니다.',
    treatment: {
      immediate: ['병든 잎을 신속히 제거합니다.'],
      prevention: [
        '90% 이상의 상대습도가 유지되지 않도록 합니다.',
        '통풍이 잘되게 하고 밀식하지 않습니다.',
        '건전한 종자를 사용하고 깨끗한 자재를 사용합니다.',
        '질소질 비료의 과용을 피합니다.',
      ],
    },
  },
  고추흰가루병: {
    description:
      '잎 뒷면 엽맥을 따라 흰가루 포자가 밀생하고 표면에 담황색 병무늬가 형성됩니다. 심하면 잎이 고사해 떨어지고 새로 나온 잎만 남습니다.',
    treatment: {
      immediate: [
        '병든 잎은 일찍 제거하여 초기 전염원을 없앱니다.',
        '등록약제 사용은 지역 농업기술센터 등 전문가 상담 후 결정하세요.',
      ],
      prevention: [
        '질소비료의 지나친 사용을 피하고 과번무하지 않게 관리합니다.',
        '건조·서늘한 조건에서 발생이 많으므로 온도와 습도를 관리합니다.',
        '발병 초 예방적 방제가 효과적입니다.',
      ],
    },
  },
};

// YOLO 클래스 'Powdry Mildew'는 작물 특정이 안 되므로 흰가루병 일반명으로 연결한다.
DISEASE_STATIC_DATA['흰가루병'] = DISEASE_STATIC_DATA['고추흰가루병'];

/**
 * YOLO 클래스명(영어, best_weight.pt에서 확인) -> 한국어 병명.
 * 'Powdry Mildew'는 모델에 저장된 오타 그대로의 클래스명이다.
 */
export const DISEASE_NAME_KO: Record<string, string> = {
  Anthracnose: '탄저병',
  'Powdry Mildew': '흰가루병',
  'Downy Mildew': '노균병',
  'Leaf Blight': '잎마름병',
  'Leaf Mold': '잎곰팡이병',
  'Frogeye Leaf Spot': '개구리눈점무늬병',
  'Alternaria Leaf Spot': '알터나리아잎무늬병',
};

export function toKoreanDiseaseName(name: string): string {
  return DISEASE_NAME_KO[name] ?? name;
}

export const GENERIC_TREATMENT = {
  immediate: [
    '병든 부위를 제거하고 다른 개체와 격리하세요.',
    '정확한 방제법은 지역 농업기술센터 등 전문가와 상담하세요.',
  ],
  prevention: ['통풍과 습도 관리를 하고, 병든 잔재물을 포장에서 제거하세요.'],
};
