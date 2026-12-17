import { HttpTestingController, RequestMatch, TestRequest } from "@angular/common/http/testing";
import { HttpRequest } from "@angular/common/http";

/**
 * Native turns the application gets to start its own asynchronous work (promise chains, route and storage reactions) before
 * it asks the Web Lock manager for the lock. It bounds only that scheduling; it says nothing about how long a grant takes.
 */
const SCHEDULING_TURNS = 2000;

const nativeTurn = () => new Promise<void>(resolve => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

/** True when the browser reports no lock held and none waiting: nothing can be dispatched behind the native Web Lock anymore. */
async function lockQueueIsIdle(): Promise<boolean> {
  const state = await navigator.locks.query();
  return !state.held?.length && !state.pending?.length;
}

/**
 * Waits for the observable dispatch behind the native Web Lock, with the exact one-request assertion intact.
 *
 * The wait follows the lock queue, not the clock or a count of turns: a grant behind a lock that is still being released (the
 * previous test, a cold first grant) can take longer than any fixed number of turns, and giving up early made the request look
 * "not dispatched" and cascaded into the following tests. It fails only when the scheduling budget is spent AND the browser
 * reports no held or pending lock and the request still has not arrived. A lock that never releases is bounded by the test timeout.
 */
export async function coordinatedRequest(http: HttpTestingController,
  match: string | RequestMatch | ((request: HttpRequest<unknown>) => boolean)): Promise<TestRequest> {
  const single = (): TestRequest | undefined => {
    const requests = http.match(match);
    if (requests.length > 1) throw new Error("Expected exactly one coordinated request");
    return requests[0];
  };
  for (let turn = 0; ; turn++) {
    const found = single();
    if (found) return found;
    if (turn >= SCHEDULING_TURNS && await lockQueueIsIdle()) {
      // The lock manager answered after the last match: the dispatch may have landed in between.
      const late = single();
      if (late) return late;
      throw new Error("The coordinated request was not dispatched");
    }
    await nativeTurn();
  }
}
