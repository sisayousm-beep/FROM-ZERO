/**
 * 용어집: 한국어 용어와 영어 원어를 짝지어 둡니다. 본문에서 <T k="...">로
 * 쓰면 처음 나올 때 영어가 함께 보이고, 누르면 이 정의로 갑니다.
 * 정의는 이 컴퓨터(Z16, DAWN)에서의 뜻을 기준으로 씁니다.
 */
export interface Term {
  k: string;
  ko: string;
  en: string;
  def: string;
  /** 처음 나오는 장. */
  ch: number;
  /** 이 컴퓨터에서 직접 볼 수 있는 곳. */
  see?: { text: string; href: string };
}

export const TERMS: Term[] = [
  // 0장
  { k: 'bit', ko: '비트', en: 'bit', ch: 0, def: '0 또는 1 하나. 전선 하나에 전압이 있는가 없는가로 나타냅니다.' },
  { k: 'binary', ko: '이진수', en: 'binary number', ch: 0, def: '자리마다 0과 1만 쓰고, 자리 값이 오른쪽부터 1, 2, 4, 8, …로 두 배씩 커지는 수 표기.' },
  { k: 'digital', ko: '디지털 신호', en: 'digital signal', ch: 0, def: '정해진 몇 가지 상태(여기서는 높음과 낮음 두 가지)만 뜻이 있는 신호. 조금 흔들려도 같은 상태로 읽힙니다.' },
  { k: 'byte', ko: '바이트', en: 'byte', ch: 0, def: '비트 8개 묶음. 256가지를 나타냅니다. 이 컴퓨터의 메모리는 바이트가 아니라 16비트 워드 단위로 읽고 씁니다.' },
  { k: 'pixel', ko: '픽셀', en: 'pixel', ch: 0, def: '그림을 이루는 점 하나. 흑백이면 1비트, 16색이면 4비트로 나타냅니다.', see: { text: '그림 화면의 메모리', href: '#/memory?addr=E000' } },
  { k: 'word', ko: '워드', en: 'word', ch: 0, def: '컴퓨터가 한 번에 다루는 비트 묶음. 이 컴퓨터의 워드는 16비트이고, 메모리 주소 하나에 워드 하나가 들어 있습니다.', see: { text: '메모리 탐색기', href: '#/memory' } },
  { k: 'hex', ko: '16진수', en: 'hexadecimal', ch: 0, def: '네 비트를 0–9, A–F 한 글자로 쓰는 표기. 16비트 워드는 16진수 네 글자입니다 (예: 1041).' },
  { k: 'ascii', ko: 'ASCII', en: 'ASCII', ch: 0, def: '글자마다 번호를 정한 약속. A는 65, a는 97, 0은 48입니다. 이 컴퓨터의 글자 화면은 칸마다 이 번호를 적어 둡니다.' },
  { k: 'twos', ko: '2의 보수', en: "two's complement", ch: 0, def: '음수를 나타내는 방법. 맨 왼쪽 비트가 1이면 음수이고, 모든 비트를 뒤집고 1을 더하면 부호가 바뀝니다. 덧셈 회로를 그대로 뺄셈에 쓸 수 있습니다.' },
  // 1장
  { k: 'gate', ko: '게이트', en: 'logic gate', ch: 1, def: '비트 몇 개를 받아 비트 하나를 내는 가장 작은 회로.' },
  { k: 'nand', ko: 'NAND', en: 'NAND gate', ch: 1, def: '두 입력이 모두 1일 때만 0을 내는 게이트. 이 컴퓨터의 모든 회로는 NAND만으로 만들어져 있습니다.', see: { text: '회로 실험실', href: '#/lab' } },
  { k: 'truth', ko: '진리표', en: 'truth table', ch: 1, def: '입력의 모든 조합과 그때의 출력을 적은 표. 조합 회로의 동작을 빠짐없이 나타냅니다.' },
  { k: 'universal', ko: '만능 게이트', en: 'universal gate', ch: 1, def: '그것 하나만으로 다른 모든 논리 함수를 만들 수 있는 게이트. NAND와 NOR가 그렇습니다.' },
  { k: 'demorgan', ko: '드모르간의 법칙', en: "De Morgan's laws", ch: 1, def: 'NOT(a AND b) = (NOT a) OR (NOT b), NOT(a OR b) = (NOT a) AND (NOT b).' },
  // 2장
  { k: 'combinational', ko: '조합 회로', en: 'combinational logic', ch: 2, def: '출력이 지금의 입력만으로 정해지는 회로. 기억이 없습니다.' },
  { k: 'halfadder', ko: '반가산기', en: 'half adder', ch: 2, def: '한 자리 두 비트를 더해 합(XOR)과 올림(AND)을 내는 회로.' },
  { k: 'fulladder', ko: '전가산기', en: 'full adder', ch: 2, def: '두 비트와 아랫자리의 올림까지 세 비트를 더하는 회로. 이 컴퓨터의 ALU에는 16개가 이어져 있습니다.', see: { text: 'ALU의 전가산기 16개', href: '#/alu' } },
  { k: 'carry', ko: '올림', en: 'carry', ch: 2, def: '한 자리의 합이 1을 넘을 때 윗자리로 넘어가는 1. 덧셈기에서는 아랫자리부터 차례로 전해집니다.' },
  { k: 'mux', ko: '멀티플렉서', en: 'multiplexer (MUX)', ch: 2, def: '선택 신호에 따라 여러 입력 중 하나를 출력으로 보내는 회로.' },
  { k: 'alu', ko: 'ALU', en: 'arithmetic logic unit', ch: 2, def: '덧셈, 뺄셈, AND, OR, 자리 이동 같은 연산을 하는 회로. 이 컴퓨터의 ALU는 NAND 1,714개입니다.', see: { text: 'ALU 작업대', href: '#/alu' } },
  { k: 'flag', ko: '플래그', en: 'flag', ch: 2, def: '연산 결과에 대한 비트 표시. Z(0이다), C(올림/빌림), N(음수), V(부호 있는 넘침). 조건 점프가 이것을 봅니다.' },
  // 3장
  { k: 'sequential', ko: '순차 회로', en: 'sequential logic', ch: 3, def: '출력이 지금의 입력과 기억된 상태로 정해지는 회로. 되먹임으로 상태를 기억합니다.' },
  { k: 'feedback', ko: '되먹임', en: 'feedback', ch: 3, def: '회로의 출력이 다시 자기 입력으로 돌아오는 연결. 값을 붙잡아 두는 기억의 원리입니다.' },
  { k: 'latch', ko: '래치', en: 'latch', ch: 3, def: '되먹임으로 1비트를 기억하는 회로. D 래치는 EN이 1인 동안 입력을 따라가고, 0이면 붙잡습니다.' },
  { k: 'flipflop', ko: '플립플롭', en: 'flip-flop', ch: 3, def: '클록이 오르는 순간에만 값을 받아들이는 1비트 기억 회로. 래치 두 개를 번갈아 여닫아 만듭니다.' },
  { k: 'clock', ko: '클록', en: 'clock', ch: 3, def: '0과 1을 규칙적으로 오가는 신호. CPU의 모든 레지스터는 클록에 맞춰 한꺼번에 바뀝니다. 한 번 오르내림이 한 사이클입니다.' },
  { k: 'register', ko: '레지스터', en: 'register', ch: 3, def: '여러 비트를 함께 기억하는 회로. 이 CPU에는 16비트 범용 레지스터 R0–R7이 있습니다 (R7은 SP).', see: { text: 'CPU 관측실', href: '#/cpu' } },
  { k: 'memory', ko: '메모리', en: 'memory (RAM)', ch: 3, def: '주소로 골라 읽고 쓰는 많은 레지스터의 모음. 이 컴퓨터는 64K 워드입니다.' },
  { k: 'address', ko: '주소', en: 'address', ch: 3, def: '메모리의 칸 번호. 16비트이므로 0000부터 FFFF까지 65,536칸입니다.' },
  // 4장
  { k: 'cpu', ko: 'CPU', en: 'central processing unit', ch: 4, def: '메모리에서 명령을 하나씩 가져와 실행하는 회로. 레지스터, ALU, 제어 장치로 이루어집니다.' },
  { k: 'pc', ko: '프로그램 카운터', en: 'program counter (PC)', ch: 4, def: '다음에 실행할 명령의 주소를 담은 레지스터.' },
  { k: 'ir', ko: '명령 레지스터', en: 'instruction register (IR)', ch: 4, def: '지금 실행 중인 명령 워드를 담아 두는 레지스터. 제어 장치는 이것을 보고 할 일을 정합니다.' },
  { k: 'fetch', ko: '인출', en: 'fetch', ch: 4, def: 'PC가 가리키는 명령을 메모리에서 읽어 IR에 넣는 단계. 이 CPU에서는 세 클록입니다.' },
  { k: 'decode', ko: '해독', en: 'decode', ch: 4, def: '명령 워드의 비트를 나누어 무슨 명령이고 어느 레지스터를 쓰는지 알아내는 일.' },
  { k: 'execute', ko: '실행', en: 'execute', ch: 4, def: '해독한 명령이 시키는 일을 하는 단계 (계산, 메모리 읽기/쓰기, 점프).' },
  { k: 'microop', ko: '마이크로 연산', en: 'micro-operation', ch: 4, def: '한 클록 동안 하는 가장 작은 일 (예: MAR ← PC). 명령 하나는 마이크로 연산 몇 개의 차례입니다.' },
  { k: 'control', ko: '제어 장치', en: 'control unit', ch: 4, def: '클록마다 어느 레지스터를 열고 ALU에 무슨 연산을 시킬지 신호를 내는 부분.' },
  { k: 'datapath', ko: '데이터 경로', en: 'datapath', ch: 4, def: '값이 흐르는 길: 레지스터 → 버스 → ALU → 레지스터, 그리고 MAR/MDR을 거쳐 메모리.' },
  { k: 'marmdr', ko: 'MAR / MDR', en: 'memory address / data register', ch: 4, def: '메모리와 CPU 사이의 창구. MAR에 주소를 넣고, 읽은 값이나 쓸 값은 MDR을 거칩니다.' },
  // 5장
  { k: 'isa', ko: '명령어 집합', en: 'instruction set architecture (ISA)', ch: 5, def: 'CPU가 알아듣는 명령의 목록과 그 비트 배치. 하드웨어와 소프트웨어 사이의 약속입니다.' },
  { k: 'machinecode', ko: '기계어', en: 'machine code', ch: 5, def: 'CPU가 직접 실행하는 명령 워드. 예: 1041은 ADD R0, R1입니다.' },
  { k: 'assembly', ko: '어셈블리어', en: 'assembly language', ch: 5, def: '기계어 명령 하나를 사람이 읽는 낱말 하나로 쓴 언어 (ADD R0, R1).' },
  { k: 'assembler', ko: '어셈블러', en: 'assembler', ch: 5, def: '어셈블리어를 기계어로 바꾸는 프로그램. 레이블의 주소도 계산해 줍니다.', see: { text: 'IDE', href: '#/ide' } },
  { k: 'label', ko: '레이블', en: 'label', ch: 5, def: '주소에 붙인 이름. 점프할 곳이나 자료의 위치를 숫자 대신 이름으로 씁니다.' },
  { k: 'immediate', ko: '즉시값', en: 'immediate', ch: 5, def: '명령 안에 바로 들어 있는 수 (MOV R0, 13의 13). 이 CPU에서는 명령 다음 워드에 놓입니다.' },
  { k: 'jump', ko: '점프', en: 'jump / branch', ch: 5, def: 'PC를 바꿔 다른 곳의 명령을 실행하게 하는 명령. 조건 점프(JZ 등)는 플래그를 보고 갈지 정합니다.' },
  { k: 'stack', ko: '스택', en: 'stack', ch: 5, def: '마지막에 넣은 것을 먼저 꺼내는 메모리 영역. SP가 맨 위를 가리키고, 아래(작은 주소)로 자랍니다. 함수 호출이 이것을 씁니다.' },
  // 6장
  { k: 'compiler', ko: '컴파일러', en: 'compiler', ch: 6, def: '고급 언어의 글을 어셈블리어(그리고 기계어)로 바꾸는 프로그램. 이 컴퓨터의 언어 SEED의 컴파일러는 TypeScript로 직접 만들었습니다.', see: { text: 'IDE의 컴파일 단계', href: '#/ide' } },
  { k: 'token', ko: '토큰', en: 'token', ch: 6, def: '소스를 의미 있는 낱말로 자른 조각 (fn, max3, (, a, …). 어휘 분석의 결과입니다.' },
  { k: 'parse', ko: '구문 분석', en: 'parsing', ch: 6, def: '토큰의 차례를 문법에 맞춰 나무 모양(구문 트리)으로 짜는 일.' },
  { k: 'ast', ko: '구문 트리', en: 'abstract syntax tree (AST)', ch: 6, def: '프로그램의 구조를 나무로 나타낸 것. 13 + 7은 + 아래에 13과 7이 달린 나무입니다.' },
  { k: 'semantic', ko: '의미 분석', en: 'semantic analysis', ch: 6, def: '이름이 정의되어 있는지, 형(type)이 맞는지 확인하는 단계.' },
  { k: 'codegen', ko: '코드 생성', en: 'code generation', ch: 6, def: '구문 트리를 어셈블리 명령으로 바꾸는 단계.' },
  { k: 'frame', ko: '스택 프레임', en: 'stack frame', ch: 6, def: '함수 한 번의 호출이 스택에 차지하는 자리: 돌아갈 주소, 이전 FP, 지역 변수.' },
  // 7장
  { k: 'boot', ko: '부팅', en: 'boot', ch: 7, def: '전원을 켠 뒤 ROM의 작은 프로그램이 디스크에서 커널을 읽어 메모리에 올리고 실행하기까지의 과정.', see: { text: '부트 ROM 소스', href: '#/sources?file=boot/bootrom.asm' } },
  { k: 'os', ko: '운영체제', en: 'operating system', ch: 7, def: '하드웨어를 관리하고 프로그램들에 화면, 키보드, 파일 같은 서비스를 주는 프로그램. 이 컴퓨터의 운영체제는 DAWN입니다.' },
  { k: 'kernel', ko: '커널', en: 'kernel', ch: 7, def: '운영체제의 중심. 커널 모드에서 돌며 장치와 메모리를 직접 다룹니다.' },
  { k: 'usermode', ko: '사용자 모드', en: 'user mode', ch: 7, def: '사용자 프로그램이 도는 모드. 입출력 명령과 커널 메모리(0x6000 아래)에 손댈 수 없습니다.' },
  { k: 'syscall', ko: '시스템 호출', en: 'system call', ch: 7, def: '사용자 프로그램이 커널에 일을 부탁하는 방법. 이 CPU에서는 SYS 명령으로 커널에 들어갑니다.' },
  { k: 'interrupt', ko: '인터럽트', en: 'interrupt', ch: 7, def: '장치(타이머, 키보드)가 CPU를 잠깐 멈추고 커널의 처리 함수를 실행하게 하는 신호.' },
  { k: 'fault', ko: '잘못 (예외)', en: 'fault / exception', ch: 7, def: '명령을 실행할 수 없을 때 CPU가 커널로 넘기는 일 (보호 위반, 알 수 없는 명령 등). 그 명령은 아무것도 바꾸지 않습니다.' },
  { k: 'filesystem', ko: '파일 시스템', en: 'file system', ch: 7, def: '디스크의 블록을 파일과 디렉터리로 묶어 관리하는 방식. DAWN은 FAT 방식을 씁니다.' },
  { k: 'shell', ko: '셸', en: 'shell', ch: 7, def: '명령을 받아 실행해 주는 프로그램. DAWN의 셸도 사용자 프로그램입니다 (/bin/sh).', see: { text: '가상 컴퓨터', href: '#/computer' } },
  // 8장
  { k: 'framebuffer', ko: '프레임 버퍼', en: 'framebuffer', ch: 8, def: '화면의 점들을 담은 메모리. 이 컴퓨터는 0xE000부터 160 × 100 점, 점마다 4비트(16색)입니다.' },
  { k: 'gameloop', ko: '게임 루프', en: 'game loop', ch: 8, def: '입력 읽기 → 상태 바꾸기 → 그리기 → 다음 틱 기다리기를 되풀이하는 실시간 프로그램의 뼈대.' },
  { k: 'library', ko: '라이브러리', en: 'library', ch: 8, def: '여러 프로그램이 함께 쓰는 함수 모음. DAWN 프로그램은 std, io, gfx를 씁니다.' },
];

export const TERM = new Map(TERMS.map((t) => [t.k, t]));
