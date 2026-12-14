// version simple de @renderer/utils/naming : vrai si la chaîne est un emoji
export const isEmoji = (s: string) => /\p{Extended_Pictographic}/u.test(s);
