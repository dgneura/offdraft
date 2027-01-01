# Third-Party Notices & Model Attributions

OffDraft's own source code (HTML, CSS, JavaScript, icons, and documentation) is licensed under the **MIT License** (see [`LICENSE`](./LICENSE)).  
OffDraft relies on the following open-source libraries and externally hosted machine learning models, each governed by its own license:

---

## 1. Runtime Libraries

### Hugging Face Transformers.js (`@huggingface/transformers` v4)
- **Source:** https://github.com/huggingface/transformers.js
- **CDN Distribution:** jsDelivr (`@huggingface/transformers@4.4.0`)
- **License:** Apache License 2.0

### ONNX Runtime Web (`onnxruntime-web`)
- **Source:** https://github.com/microsoft/onnxruntime
- **License:** MIT License

### `coi-serviceworker` (v0.1.7)
- **Author:** Guido Zuidhof and contributors
- **Source:** https://github.com/gzuidhof/coi-serviceworker
- **License:** MIT License  
  Used to inject `Cross-Origin-Opener-Policy` and `Cross-Origin-Embedder-Policy` headers on static hosts such as GitHub Pages so multi-threaded WebAssembly (`SharedArrayBuffer`) can operate in the browser.

---

## 2. Selectable AI Models (Downloaded On Demand by the User)

OffDraft does **not** bundle or redistribute model weights inside this repository. Models are fetched directly from Hugging Face Hub **only when explicitly requested by the user** and remain subject to their respective upstream model licenses:

1. **`TeXlyre/grammar-t5-small-onnx`** *(Default / Fast)*
   - **Repository:** https://huggingface.co/TeXlyre/grammar-t5-small-onnx
   - **Upstream Model:** `huytd189/grammar-t5-small` (fine-tuned from `google/flan-t5-small` on Grammarly's CoEdIT dataset)
   - **License:** MIT License

2. **`vikasghodke/quietchip-grammar-coedit-small-onnx`** *(Compact CoEdIT)*
   - **Repository:** https://huggingface.co/vikasghodke/quietchip-grammar-coedit-small-onnx
   - **Upstream Model:** `jbochi/coedit-small` (Flan-T5-Small fine-tuned on Grammarly's CoEdIT dataset)
   - **License:** Apache License 2.0

3. **`Xenova/t5-base-grammar-correction`** *(Better Quality — Non-Commercial)*
   - **Repository:** https://huggingface.co/Xenova/t5-base-grammar-correction
   - **Upstream Model:** `vennify/t5-base-grammar-correction` (trained on the JFLEG dataset)
   - **License:** **CC-BY-NC-SA-4.0** (Creative Commons Attribution-NonCommercial-ShareAlike 4.0)  
   *Note:* Because of the upstream `CC-BY-NC-SA-4.0` license, this optional model is intended strictly for personal, educational, and non-commercial use. If you need purely permissive commercial terms, choose one of the MIT or Apache-2.0 models above.
