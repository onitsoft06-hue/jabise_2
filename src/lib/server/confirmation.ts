// "사용자가 정말로 확인했는가"를 검사하는 도구입니다. (메일 발송 같은 되돌릴 수 없는 작업의 마지막 안전장치)
// AI가 스스로 "확인받았다"고 말해도, 서버가 사용자의 실제 메시지를 보고 다시 검사합니다.

// 거절/보류 표현이 하나라도 있으면 확인으로 인정하지 않습니다.
const NEGATIVE =
  /(아니|아냐|아뇨|취소|하지\s*마|보내지\s*마|말고|잠깐|잠시|기다려|나중에|\bno\b|\bnope\b|\bnot\b|don'?t|\bcancel\b|\bstop\b|\bwait\b)/i;

// 확인으로 인정하는 "단독 단어"
const AFFIRMATIVE_TOKEN =
  /^(네+|넵|넹|예+|응+|어+|그래+|그럼|좋아+|좋습니다|좋아요|맞아|맞아요|맞습니다|확인|확인했어|보내|보내줘|보내요|보내주세요|보내세요|발송|진행|오케이|ㅇㅇ|ㅇㅋ|yes|yeah|yep|y|ok|okay|sure|send|confirm|confirmed|correct)$/i;

// 확인으로 인정하는 "구절"
const AFFIRMATIVE_PHRASE = /(보내\s*줘|보내\s*주세요|보내\s*세요|보내\s*라|발송\s*해|send\s*it|go\s*ahead|yes\s*,?\s*send|please\s*send)/i;

export function isExplicitConfirmation(text: string): boolean {
  const t = text.trim();
  if (t.length === 0 || t.length > 200) return false; // 너무 긴 말은 확인이 아니라 새 요청일 가능성이 큼
  if (NEGATIVE.test(t)) return false;
  if (AFFIRMATIVE_PHRASE.test(t)) return true;
  const tokens = t
    .replace(/[.,!?~…"'()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  return tokens.some((tok) => AFFIRMATIVE_TOKEN.test(tok));
}
