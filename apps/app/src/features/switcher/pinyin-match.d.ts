declare module 'pinyin-match' {
  const PinyinMatch: { match(input: string, keys: string): [number, number] | false };
  export default PinyinMatch;
}
