# The embedding service online (PILOT-B2): text-embeddings-inference with BGE-M3 inside the image, so a start needs no
# download. The same image, model and revision as the service `embeddings` of compose.yaml. CDK builds it as an asset
# of infra/embeddings.ts, only while EMBEDDINGS_ONLINE in infra/stack.ts is true.

# The files of the model, fetched on the machine that builds, whatever its processor: this stage only downloads.
FROM --platform=$BUILDPLATFORM python:3.13.18-slim AS model
RUN pip install --no-cache-dir huggingface_hub==0.36.0
# The weights in both forms that text-embeddings-inference reads (PyTorch and ONNX), the tokenizer and the pooling
# settings. Not the pictures of the README nor the ColBERT and sparse heads, which the service does not use.
RUN huggingface-cli download BAAI/bge-m3 \
      --revision 5617a9f61b028005a4858fdac845db406aefb181 \
      --local-dir /model \
      --include "*.json" "sentencepiece.bpe.model" "pytorch_model.bin" "1_Pooling/*" "onnx/*" \
    && rm -rf /model/.cache

# The service runs on amd64 only (the image exists for no other platform). This stage only copies, so building it on
# an ARM machine needs no emulation.
FROM ghcr.io/huggingface/text-embeddings-inference:cpu-1.10
COPY --from=model /model /model
ENV HF_HUB_OFFLINE=1
# As in compose.yaml: with the standard values the service needs more than 6 GB of memory at the start.
CMD ["--model-id=/model", "--max-batch-tokens=1024", "--max-client-batch-size=16", "--auto-truncate"]
