export declare const record: import("convex/server").RegisteredMutation<"public", {
    amountCents?: number | undefined;
    reason?: string | undefined;
    lost?: boolean | undefined;
    outcome?: string | undefined;
    status: "opened" | "closed";
    processor: "stripe" | "paypal";
    now: number;
    paymentRef: string;
    disputeId: string;
}, Promise<"foreign" | "recorded">>;
//# sourceMappingURL=disputes.d.ts.map