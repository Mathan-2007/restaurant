# Kitchen printing

When an active printer is configured, new and edited tickets queue a thermal layout. Kitchen staff can queue reprints and retry failed jobs. The kitchen job list includes the delivery status, attempt count, last attempt time, and printer name and activity. Manual reprints and retries create audit records.

## Production bridge

Set `PRINT_BRIDGE_URL` to the HTTPS base URL of a bridge you operate. Set `PRINT_BRIDGE_TOKEN` to an independently generated credential of at least 32 Bearer token characters and configure the bridge to require it. The worker uses this server configuration for every production printer. The bridge routes the supplied printer ID to its configured device.

The worker sends `POST /print` with `Authorization: Bearer <token>` and a JSON body containing `jobId`, `printerId`, `paperWidth` and `payload`. It rejects redirects and allows 10 seconds for a response. For a physical delivery, the bridge returns HTTP 2xx, `Content-Type: application/json`, and a response of at most 2 KiB containing the same `jobId` and `delivered: true`. The bridge must send that acknowledgement only after the device has acknowledged delivery. It must also persist `jobId` as its deduplication key and return the original delivery result on retry. This covers a response lost after the printer accepted a job. An intentional reprint gets a new job ID.

The worker retries up to five times. It recovers expired claims and prevents an expired worker from overwriting the latest attempt. A terminal failure appears in the kitchen print-job list and can be retried with the same job ID.

The status list displays legacy jobs marked printed before the current acknowledgement tracking as `UNVERIFIED`. The migration preserves the original records and timestamps. An operator can intentionally reprint the ticket if the kitchen needs another copy.

## Local simulation

For a local simulator, run `node tests/print_bridge_simulator.mjs` and set the printer bridge URL or `PRINT_BRIDGE_URL` to `http://127.0.0.1:14318`. Simulated acknowledgments set the status to `SIMULATED` without a physical delivery timestamp. Production does not accept simulation.

Physical printer delivery remains unverified without the deployment bridge and hardware. The production bridge must supply persistent deduplication and device acknowledgement before live printing is enabled.
