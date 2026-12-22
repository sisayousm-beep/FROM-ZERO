# FROM ZERO — The Birth of a Computer

> From a single bit to an entire world.

NAND 게이트 하나에서 시작해 ALU, 메모리, CPU, 명령어 집합과 어셈블러, 자체
프로그래밍 언어와 컴파일러, 부트 ROM과 운영체제, 그리고 그 위의 응용 프로그램과
게임까지 직접 만든 컴퓨터입니다. 브라우저 안에서 돌아가며, 컴퓨터가 어떻게
생겨나는지 단계별로 배우는 학습 과정(Journey)이 함께 들어 있습니다.

화면에 보이는 것은 모두 이 컴퓨터가 실제로 계산한 결과입니다. 운영체제는 HTML로
흉내 낸 것이 아니라 Z16 CPU에서 실행되는 SEED 프로그램이고, 게임도 이 CPU 위에서
돌아가는 SEED 프로그램입니다. 컴파일러, 어셈블러, 운영체제를 외부에서 가져다
쓰지 않았고, 미리 만들어 둔 기계어 파일도 없습니다. 앱이 켜질 때마다 부트 ROM은
어셈블러로, 커널과 모든 프로그램은 컴파일러로 소스에서 새로 만들어집니다.

Build a computer. Not the illusion of one.

## 계층

| 층 | 무엇 | 코드 | 앱에서 보는 곳 |
|---|---|---|---|
| L0 | 비트, 16비트 낱말 | `src/core/logic/netlist.ts` | 계층 지도, Journey 0장 |
| L1 | NAND 하나로 만든 모든 게이트 | `netlist.ts`, `sim.ts`, `chips.ts` | 회로 실험실 |
| L2 | 가산기, 시프터, NAND 1,714개로 된 16비트 ALU | `chips.ts`, `alu.ts` | ALU 화면 |
| L3 | 래치, 플립플롭, 레지스터, RAM | `chips.ts`, `machine.ts` | 회로 실험실, 메모리 탐색기 |
| L4 | Z16 CPU: 마이크로코드, 정밀 실행과 고속 실행 | `src/core/cpu` | CPU 관측실 |
| L5 | 명령어 집합(ISA)과 어셈블러 ZASM | `src/core/isa`, `src/core/asm` | IDE |
| L6 | 프로그래밍 언어 SEED와 컴파일러 | `src/core/seed` | IDE, `13 + 7` 추적 |
| L7 | 부트 ROM과 운영체제 DAWN | `src/sys/boot`, `src/sys/kernel` | 컴퓨터 화면 |
| L8 | 셸, 편집기, 계산기, 게임 두 개 | `src/sys/bin` | 컴퓨터 화면 |

## 실행하기

Node 22로 개발하고 시험했습니다.

```bash
npm install
```

```bash
npm run dev
```

`npm run dev`가 알려 주는 주소를 브라우저로 엽니다. 배포용으로 만들려면
`npm run build`를 실행하고, 결과물은 `dist/`에 생깁니다(정적 파일만 있으면
되고 서버는 필요 없습니다).

```bash
npm test
```

단위·통합·차등·결함 주입 테스트입니다. 브라우저 테스트(`npm run test:e2e`),
결함마다 전체 테스트 다시 돌리기(`npm run test:mutation`), 성능 측정
(`npm run perf`), 장시간 실행(`npm run soak -- 60`, 60은 분)은
[docs/TESTING.md](docs/TESTING.md)에 설명이 있습니다.

## 화면

- **계층**(첫 화면): L0부터 L8까지, 층마다 그 층의 실제 엔진으로 돌아가는 시연이
  있습니다. 자가 점검 버튼을 누르면 이 브라우저에서 엔진들을 서로 비교합니다.
- **여정(Journey)**: 0–8장. 장마다 왜(동기) → 개념 → 해 보기(시연) → 실습(자동
  채점과 피드백) → 정리 순서로 진행합니다. 실습은 44개이고, 각 실습에 5단계
  힌트가 있습니다. 채점은 만든 회로나 프로그램을 실제 엔진으로 돌려서 합니다.
  앞에서 만든 회로 부품은 뒤의 실습에서 그대로 쓰입니다(누적 구축). 깊이는
  처음·보통·깊이(Beginner·Standard·Advanced) 세 단계이고, 진행 상황은 이
  브라우저에 저장됩니다.
- **회로 실험실**: 부품을 놓고 선을 이어 회로를 만듭니다. 출력이 바로 계산되고,
  진리표, 확대·이동, 저장·불러오기, 예제, 배선 오류 검사를 지원합니다. 끝나지
  않는 되먹임 고리는 감지해서 알려 줍니다.
- **ALU**: 자리올림이 비트마다 전파되는 과정을 게이트 지연 단위로 보여 줍니다.
- **CPU**: 명령 하나가 클록마다 어떤 마이크로 연산을 거치는지 보여 줍니다.
- **메모리**: 실행 중인 컴퓨터의 65,536 낱말 전체를 영역과 기호로 나누어 보여
  줍니다.
- **IDE**: SEED와 ZASM 편집기입니다. 컴파일의 모든 단계(토큰, 구문 트리,
  어셈블리, 기계어)를 볼 수 있고, 소스 수준 디버거가 있으며, 만든 프로그램을
  가상 컴퓨터에 설치할 수 있습니다.
- **컴퓨터**: 가상 컴퓨터입니다. 부팅하면 DAWN의 셸이 뜨고, 키보드로 명령을
  입력합니다. 화면과 스피커가 있고, 디스크는 브라우저에 저장됩니다.
- **13 + 7**: `let result = 13 + 7;` 한 줄이 글자에서 NAND 게이트의 신호가 되기까지를
  실제 실행 기록으로 따라갑니다.
- **소스**: 이 컴퓨터를 이루는 모든 소스 파일을 실제 주소, 크기와 함께 보여
  줍니다.

## 문서

| 문서 | 내용 |
|---|---|
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | 계층 구조와 코드 배치, 앱 구조 |
| [HARDWARE.md](docs/HARDWARE.md) | NAND, 시뮬레이터, 칩, ALU, 메모리, 장치 |
| [ISA.md](docs/ISA.md) | Z16 명령어 집합, 인코딩과 클록 수, 포트, 메모리 지도 |
| [LANGUAGE.md](docs/LANGUAGE.md) | SEED 언어 |
| [COMPILER.md](docs/COMPILER.md) | SEED 컴파일러의 단계 |
| [OS.md](docs/OS.md) | 부팅, 커널, 시스템 호출, 파일 시스템, 셸, 프로그램 |
| [TESTING.md](docs/TESTING.md) | 테스트와 결함 주입 |
| [PERFORMANCE.md](docs/PERFORMANCE.md) | 측정한 성능과 측정 환경 |
| [LIMITATIONS.md](docs/LIMITATIONS.md) | 한계와 하지 않은 것 |
| [DEMO.md](docs/DEMO.md) | 12단계 시연 |
| [REPORT.md](docs/REPORT.md) | 최종 보고서와 자체 평가 |

이 문서들에 있는 표(명령 인코딩, 포트, 시스템 호출 등)는 코드에서 생성됩니다.
코드와 문서가 어긋나면 `tests/docs.test.ts`가 실패합니다.

## 알아 둘 것

- CPU가 실행되는 동안 게이트 수준으로 시뮬레이션되는 것은 ALU뿐입니다. 레지스터와
  메모리는 같은 동작을 하는 배열입니다. 자세한 경계는
  [LIMITATIONS.md](docs/LIMITATIONS.md)에 있습니다.
- 실제 초심자를 대상으로 한 사용자 테스트는 하지 않았습니다.

## 기술

TypeScript, React, Vite, CodeMirror 6(코드 편집기), IBM Plex 글꼴. 테스트는
Vitest와 Playwright로 합니다. 외부 라이브러리는 화면, 코드 편집, 테스트에만
쓰고, 컴퓨터 자체(게이트 시뮬레이터, CPU, 어셈블러, 컴파일러, 운영체제)는 모두
이 저장소의 코드입니다.
