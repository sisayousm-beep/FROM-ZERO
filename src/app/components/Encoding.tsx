/**
 * An instruction word split into its fields, so the encoding is visible:
 *   15..12 major | 11..9 rd | 8..6 rs | 5..0 minor
 */
import {
  AMODE, COND_JUMP_NAMES, FN, FN_NAMES, MAJOR, PORT_NAMES, REG_NAMES, SR_NAMES, SYSOP_NAMES, classify, fieldMajor, fieldMinor, fieldRd, fieldRs,
} from '../../core/isa/isa';

const MAJOR_NAMES = Object.fromEntries(Object.entries(MAJOR).map(([k, v]) => [v, k])) as Record<number, string>;

export interface FieldInfo {
  major: string;
  rd: string | null;
  rs: string | null;
  minor: string;
  cls: string;
}

export function fieldInfo(w: number): FieldInfo {
  const k = classify(w);
  const minor = fieldMinor(w);
  const rd = REG_NAMES[fieldRd(w)];
  const rs = REG_NAMES[fieldRs(w)];
  const major = MAJOR_NAMES[fieldMajor(w)] ?? '?';
  let usesRd = false;
  let usesRs = false;
  let m = String(minor);
  switch (k) {
    case 'nop': case 'halt': case 'wait': case 'ei': case 'di': case 'sys': case 'iret': case 'brk':
      m = SYSOP_NAMES[minor];
      break;
    case 'alu': case 'mul':
      usesRd = true;
      usesRs = minor !== FN.NOT && minor !== FN.NEG;
      m = `${FN_NAMES[minor]} (ALU 기능)`;
      break;
    case 'alui': case 'muli':
      usesRd = true;
      m = `${FN_NAMES[minor]} + 즉값 워드`;
      break;
    case 'ld': case 'st':
      usesRd = true;
      usesRs = minor !== AMODE.ABS;
      m = minor === AMODE.REG ? '[rs]' : minor === AMODE.REGOFF ? '[rs + 변위 워드]' : '[주소 워드]';
      break;
    case 'push': case 'pop':
      usesRd = true;
      m = k.toUpperCase();
      break;
    case 'jmp': case 'jmpr':
      usesRd = k === 'jmpr';
      m = `${COND_JUMP_NAMES[minor & 15]}${k === 'jmpr' ? ' (목적지=rd)' : ' + 주소 워드'}`;
      break;
    case 'call': case 'callr':
      usesRd = k === 'callr';
      m = k === 'callr' ? '목적지=rd' : '주소 워드';
      break;
    case 'ret':
      m = '—';
      break;
    case 'in': case 'out':
      usesRd = true;
      m = `포트 0x${minor.toString(16).toUpperCase().padStart(2, '0')}${PORT_NAMES[minor] ? ' ' + PORT_NAMES[minor] : ''}`;
      break;
    case 'mfsr': case 'mtsr':
      usesRd = true;
      m = SR_NAMES[minor] ?? '?';
      break;
    default:
      m = '잘못된 명령';
  }
  return { major, rd: usesRd ? rd : null, rs: usesRs ? rs : null, minor: m, cls: k };
}

const FIELDS: { name: string; from: number; to: number; cls: string }[] = [
  { name: 'major', from: 15, to: 12, cls: 'f-major' },
  { name: 'rd', from: 11, to: 9, cls: 'f-rd' },
  { name: 'rs', from: 8, to: 6, cls: 'f-rs' },
  { name: 'minor', from: 5, to: 0, cls: 'f-minor' },
];

/** The 16 bits of an instruction word, coloured by field. */
export function EncodedWord({ w, compact, labels = true }: { w: number; compact?: boolean; labels?: boolean }) {
  const info = fieldInfo(w);
  const meaning = [info.major, info.rd ?? '·', info.rs ?? '·', info.minor];
  return (
    <span className={'enc' + (compact ? ' compact' : '')}>
      {FIELDS.map((f, i) => {
        let bits = '';
        for (let b = f.from; b >= f.to; b--) bits += (w >>> b) & 1;
        const unused = (f.name === 'rd' && !info.rd) || (f.name === 'rs' && !info.rs);
        return (
          <span key={f.name} className={'enc-f ' + f.cls + (unused ? ' unused' : '')} title={`${f.name} (비트 ${f.from}–${f.to}) = ${parseInt(bits, 2)}: ${meaning[i]}`}>
            <span className="enc-bits">{bits}</span>
            {labels && !compact && <span className="enc-l">{f.name === 'major' ? info.major : f.name === 'minor' ? meaning[3] : unused ? '안 씀' : meaning[i]}</span>}
          </span>
        );
      })}
    </span>
  );
}
