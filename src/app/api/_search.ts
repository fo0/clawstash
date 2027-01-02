import { NextResponse } from 'next/server';
import { refusedBody } from '@/app/api/_helpers';
import { isSearchRefusedError } from '@/server/search-queue';

/** The answer of a route to a search; a 503 when too many others wait for theirs. */
export async function answerSearch(search: Promise<object>): Promise<NextResponse> {
  try {
    return NextResponse.json(await search);
  } catch (err) {
    if (!isSearchRefusedError(err)) throw err;
    return refusedBody({ status: 503, message: err.message });
  }
}
