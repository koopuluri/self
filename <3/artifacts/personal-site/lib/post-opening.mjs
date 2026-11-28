// Leading blank lines are not content; a soft wrap on screen is not a newline.
export function postOpening(markdown) {
  return markdown.trimStart().split(/\r\n?|\n/, 1)[0].trimEnd();
}
