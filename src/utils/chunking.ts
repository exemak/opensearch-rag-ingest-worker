import { RecursiveCharacterTextSplitter } from '@langchain/textsplitters';

import { prepareTextForChunking } from './text';

export async function splitTextToChunks(params: {
  inputText: string;
  chunkSize?: number;
  chunkOverlap?: number;
}): Promise<{ cleanedText: string; chunkTexts: string[] }> {
  const cleanedText = prepareTextForChunking(params.inputText);

  const textSplitter = new RecursiveCharacterTextSplitter({
    chunkSize: params.chunkSize ?? 1400,
    chunkOverlap: params.chunkOverlap ?? 200,
    separators: ['\n\n---\n\n', '\n\n', '\n', ' ', ''],
  });

  const chunkTexts = await textSplitter.splitText(cleanedText);

  return { cleanedText, chunkTexts };
}

export function estimateStartOffsetsBySearch(
  fullText: string,
  chunkTexts: string[],
): Array<[number, number]> {
  const offsets: Array<[number, number]> = [];
  let cursor = 0;

  for (const chunkText of chunkTexts) {
    const index = fullText.indexOf(chunkText, cursor);
    const start = index >= 0 ? index : cursor;
    const end = start + chunkText.length;
    offsets.push([start, end]);
    cursor = Math.max(cursor, end);
  }

  return offsets;
}
