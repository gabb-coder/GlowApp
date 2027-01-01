// A chapter in the Bible app, which opens by itself on a phone that has it, or else on its website: NIV in English and 新译本 in Chinese.
const VERSIONS = { en: 111, 'zh-Hans': 41 }
export const bibleLink = ({ book, first }, language) => `https://www.bible.com/bible/${VERSIONS[language] ?? VERSIONS.en}/${book}.${first}`
