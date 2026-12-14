# QuickNote

켜자마자 바로 적는 가벼운 Windows markdown 노트 앱.

- 노트 1개 = `.md` 파일 1개 (기본 폴더 `Documents\Notes`). 다른 앱(Obsidian, VS Code)에서도 열 수 있음.
- 라이브 프리뷰: 커서가 있는 줄은 원문, 나머지는 서식 적용.
- 자동 저장 (입력을 멈추고 0.5초 후). 앱을 켜면 마지막 노트가 열림.

## 지원하는 markdown

- 제목, 굵게, 기울임, 취소선, 인라인 코드, 링크, 인용, 목록, 체크박스, 구분선
- GFM 표, 코드 블록 문법 색상
- 수식: `$E=mc^2$`, `$$ ... $$` (KaTeX)
- 다이어그램: ```` ```mermaid ````
- 이미지 붙여넣기 → `assets/` 폴더에 저장 후 표시

## 단축키

| 키 | 동작 |
|---|---|
| Ctrl+N / Ctrl+T | 새 노트 |
| Ctrl+F | 현재 노트에서 찾기/바꾸기 |
| Ctrl+P | 모든 노트 검색 (결과가 없을 때 Enter → 새 노트) |
| Ctrl+B | 노트 목록 열기/닫기 |
| Ctrl+Shift+M | Markdown 프리뷰 켜기/끄기 (끄면 기호가 그대로 보임) |
| Ctrl+W | 창 닫기 (저장 후 닫음) |

목록에서 마우스 오른쪽 버튼: 이름 바꾸기, 휴지통으로 보내기.

## 설치

[Releases](../../releases)에서 `QuickNote_x.y.z_x64-setup.exe`를 받아 실행.

## 개발

필요: Node.js, Rust, Visual Studio C++ 빌드 도구, WebView2 (Windows 11 기본 포함)

```sh
npm install
npm run tauri dev     # 개발 실행
npm run tauri build   # 설치 파일 생성 → src-tauri/target/release/bundle/nsis/
cd src-tauri && cargo test
```

구성: Tauri 2 (Rust) + Vite + TypeScript + CodeMirror 6
