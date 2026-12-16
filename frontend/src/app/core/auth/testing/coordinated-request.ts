import { HttpTestingController, RequestMatch, TestRequest } from "@angular/common/http/testing";
import { HttpRequest } from "@angular/common/http";

/** Waits for the observable dispatch behind the native Web Lock, with the exact one-request assertion intact. */
export async function coordinatedRequest(http: HttpTestingController,
  match: string | RequestMatch | ((request: HttpRequest<unknown>) => boolean)): Promise<TestRequest> {
  // Native turns allow the lock task to run without advancing the mocked HTTP deadline clock.
  for (let turn = 0; turn < 2000; turn++) {
    const requests = http.match(match);
    if (requests.length === 1) return requests[0];
    if (requests.length > 1) throw new Error("Expected exactly one coordinated request");
    await new Promise<void>(resolve => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  throw new Error("The coordinated request was not dispatched");
}
