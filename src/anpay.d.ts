declare namespace Anpay {
    export interface Status { id: string; status: 'open' | 'routing' | 'awaiting_gateway' | 'paid' | 'failed' | 'cancelled' | 'expired' | 'rejected' | 'refunded' | 'partially_refunded'; reason: string | null }
    export interface ReturnInfo { sessionId: string; status: string | null; reason: string | null; signed: boolean }
    export interface Gateways { mode: 'single' | 'failover' | 'balance' | 'customer_choice'; gateways: { gateway: string; label: string }[]; offline: boolean; reason: string | null; amount: string }
    export interface WaitOptions { interval?: number; timeout?: number; onUpdate?: (s: Status) => void; until?: () => boolean; signal?: AbortSignal }
    export interface AnpayError extends Error { status: number; code: string }

    export interface AnpayClient {
        version: string;
        redirectToCheckout(url: string): void;
        openPopup(url: string | (() => Promise<string | { id: string; url: string }>), opts?: WaitOptions & { width?: number; height?: number; sessionId?: string }): Promise<Status>;
        getStatus(sessionId: string): Promise<Status>;
        waitForResult(sessionId: string, opts?: WaitOptions): Promise<Status>;
        availableGateways(amount: number, currency?: string, country?: string): Promise<Gateways>;
        mountGatewayList(target: string | Element, opts: { amount: number; currency?: string; country?: string; offlineLabel?: string }): Promise<Gateways>;
    }
}

declare const Anpay: {
    init(options: { baseUrl: string; publishableKey?: string; fetch?: typeof fetch; window?: Window }): Anpay.AnpayClient;
    parseReturn(search?: string): Anpay.ReturnInfo | null;
    isSettled(s: { status: string; reason: string | null }): boolean;
    VERSION: string;
};
// The file is CommonJS (and a plain <script>): `import Anpay from` needs esModuleInterop, which most setups have on.
export = Anpay;
export as namespace Anpay;
