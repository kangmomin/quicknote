/** 노트를 바꿀 때마다 1 증가. 비동기 작업이 끝났을 때 아직 같은 노트인지 확인하는 용도 */
let gen = 0;
export const docGeneration = () => gen;
export const bumpGeneration = () => ++gen;
