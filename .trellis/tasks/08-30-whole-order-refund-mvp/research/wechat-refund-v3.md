# WeChat Pay API v3 Refund Research

Date: 2026-08-30

## Official Sources

- Apply for refund: https://pay.wechatpay.cn/doc/v3/merchant/4012587971
- Query refund by merchant refund number: https://pay.wechatpay.cn/doc/v3/merchant/4012791863
- Refund result notification: https://pay.wechatpay.cn/doc/v3/merchant/4013070388
- JSAPI payment guide and merchant identity context: https://pay.wechatpay.cn/doc/v3/merchant/4012791870
- Merchant-ID consistency FAQ: https://pay.wechatpay.cn/doc/v3/merchant/4013071200

## Protocol Facts

- Refund creation uses `POST /v3/refund/domestic/refunds`.
- Merchant retry must reuse the original `out_refund_no`; it is the stable idempotency key.
- A successful create response means the request was accepted, not that funds have arrived.
- Final state must be obtained from a verified refund notification or an active query.
- Active query uses `GET /v3/refund/domestic/refunds/{out_refund_no}`.
- Refund notifications are signed and contain an encrypted resource; the handler must verify the original body before AEAD_AES_256_GCM decryption.
- Provider facts include merchant order/refund numbers, WeChat transaction/refund identifiers, status, amount and currency; domain convergence must compare all facts with stored server data.

## Design Implications

- Keep `PROCESSING` after create acceptance, timeout or unknown response.
- Map verified `SUCCESS` to `SUCCEEDED`; map explicit `ABNORMAL/CLOSED` to `FAILED` for manual handling.
- Notification and query share one monotonic convergence function.
- Never accept amount, transaction number, merchant identity or refund status from the mini-program client.
- Production requires a valid HTTPS notification URL and the same merchant identity/credentials used by the original payment.
- Business after-sales policy may be stricter than the provider limit; T03 uses `REFUND_AFTER_SALES_DAYS` and fails closed if it is absent or invalid.
