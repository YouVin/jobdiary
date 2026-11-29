import { clsx } from 'clsx';

// 문장 안이나 이름표 옆의 글자 링크 (#202). next/link의 <Link className={textLinkClassName()}>처럼 쓴다.
// - brand: 다음 행동으로 가는 링크 (가입하기, 비밀번호 찾기). 파란 굵은 글자.
// - quiet: 문장 속 참고 링크 (이용약관). 본문색 + 밑줄로 링크임을 색 말고도 알린다.
export type TextLinkTone = 'brand' | 'quiet';

const TONE: Record<TextLinkTone, string> = {
  brand: 'font-semibold text-text-brand hover:text-action-hover hover:underline',
  quiet: 'text-text-primary underline underline-offset-2 hover:text-text-brand',
};

// 글자 링크·글자 버튼의 누름 영역을 위아래 8px씩 넓힌다(#335). 글자 높이(15~23px)만으로는 휴대폰에서 누르기 어렵다.
// 보이지 않는 ::after로 넓혀서 줄 간격과 배치는 그대로다. 문장 속 글자(inline)에도 쓸 수 있다.
export const TAP_AREA_CLASS = 'relative after:absolute after:-inset-x-1 after:-inset-y-2';

export function textLinkClassName(tone: TextLinkTone = 'brand', className?: string): string {
  return clsx(
    TAP_AREA_CLASS,
    'cursor-pointer rounded-xs transition-colors duration-fast focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-focus-ring',
    TONE[tone],
    className,
  );
}
