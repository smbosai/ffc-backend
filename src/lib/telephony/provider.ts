// The seam to a real phone system. The app keeps its own record of each call (see ../phone/store); a provider only
// moves audio. TODO(provider): not chosen yet (CallRail forwarding, RingCentral, Twilio or Telnyx). A real one needs:
//  - an incoming-call webhook that VERIFIES the provider's signature over the RAW body, is idempotent per provider
//    call id, then calls ring() in ../phone/store;
//  - transfer numbers kept on the server, keyed by the ids in TRANSFER_TARGETS (free text would allow toll fraud);
//  - counsel's answer on whether the agent's tick is enough proof of spoken consent without a recording;
//  - a browser or desk-phone audio leg (the Permissions-Policy header in src/proxy.ts blocks the microphone today);
//  - call-ended and missed-call events, so a hang-up by the caller closes the screen.
// Recording and the AI agent are deliberately NOT here. TODO(recording): before any audio is kept, play a recording
// notice and get agreement first; Florida (and some other states) require ALL parties to consent.
export interface TelephonyProvider {
  readonly name: string;
  answer(callId: string, agentId: string): Promise<void>;
  decline(callId: string, agentId: string): Promise<void>;
  mute(callId: string, on: boolean): Promise<void>;
  hold(callId: string, on: boolean): Promise<void>;
  transfer(callId: string, to: string): Promise<void>;
  hangUp(callId: string): Promise<void>;
}

/** Does nothing, successfully. No audio, no network. */
export const mockProvider: TelephonyProvider = {
  name: "mock",
  async answer() {}, async decline() {}, async mute() {}, async hold() {}, async transfer() {}, async hangUp() {},
};

export const telephony = (): TelephonyProvider => mockProvider;
