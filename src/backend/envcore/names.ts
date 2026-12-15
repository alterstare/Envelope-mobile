// 이름 번역 (Envelope core/names/translate.ts): work codes and track numbers
// are cut off before a name goes to the translator and put back after, so
// only words are translated.

// "RJ01234567 ", "01_", "1.", "0-1.", "トラック１_", "Track 2 ", "Tr03-" …
const PREFIX = /^(?:(?:RJ|VJ|BJ)\d{6,8}[\s_\-]*|[0-9０-９]+(?:[-.][0-9０-９]+)*[._\-)）\s]+|(?:トラック|track|tr\.?)\s*[0-9０-９]+[._\-\s]*)/i

export function splitName(name: string): { prefix: string; body: string } {
  let prefix = ''
  let rest = name
  for (let m = rest.match(PREFIX); m && m[0]; m = rest.match(PREFIX)) {
    prefix += m[0]
    rest = rest.slice(m[0].length)
  }
  return { prefix, body: rest }
}

const hasJapanese = (s: string): boolean => /[぀-ヿ㐀-鿿]/.test(s)

// A name worth translating: Japanese left after the code / track number.
export const needsTranslation = (name: string): boolean => hasJapanese(splitName(name).body)
