/**
 * Sends a long list a part at a time, in order, and gives back every answer. The server takes only so many at once; a
 * person who chose "Approve 240" chose all of them. When a part fails, the ones before it are done and the lists on
 * screen show it, so pressing again goes on with the rest.
 */
export async function inParts<Item, Answer>(items: readonly Item[], most: number, send: (part: Item[]) => Promise<Answer>): Promise<Answer[]> {
  const answers: Answer[] = [];
  for (let from = 0; from < items.length; from += most) answers.push(await send(items.slice(from, from + most)));
  return answers;
}
