# OpenCV 5 prescription preprocessing on AWS Lambda

This stateless OpenCV 5 container detects a four-corner document, rectifies perspective, enhances local contrast, and adaptively thresholds it before existing Tesseract/ML Kit OCR. If no confident page is found, it returns `processing_applied: false` and the app keeps its existing OCR path. It emits quality metrics only; it does not classify medicines, diagnose, store images, or log image payloads.

Run synthetic-only tests in this directory with `python -m unittest -v test_app.py`. The fixture is generated in memory; no patient documents are used.

## Non-production deployment only

No AWS resources are created by this change. After separate security/cost approval, use `sam build --use-container` and `sam deploy --guided` in a dedicated non-production account. Supply a random 32+ character `OpenCvServiceToken` securely; never commit it. Put the resulting URL and same token in the Appwrite bridge's secret `OPENCV_VISION_ENDPOINT` and `OPENCV_VISION_TOKEN`. Register that function with Users-only execution and verify Appwrite caller-ID headers before setting the default-off web flag.

The Function URL is publicly reachable (`AuthType: NONE`) and token-gated only; this is a prototype, not a production PHI boundary. Before real health records, add managed authentication/rate limiting, review Appwrite file access/retention, and rotate secrets. Images are processed in memory with a 4 MiB cap and are not logged or persisted by this code. **The AWS competition requirement is not proven until deployed and demonstrated on AWS with synthetic or de-identified images.**
