export const ADVANCED_SEARCH_MODEL_ID = 'Xenova/bge-small-zh-v1.5';
export const ADVANCED_SEARCH_MODEL_REVISION = '75c43b069aac4d136ba6bc1122f995fedcfd2781';
export const ADVANCED_SEARCH_MODEL_DIMENSION = 512;
export const ADVANCED_SEARCH_MODEL_FILE = 'onnx/model_quantized.onnx';
export const ADVANCED_SEARCH_QUERY_INSTRUCTION = '为这个句子生成表示以用于检索相关文章：';

export const ADVANCED_SEARCH_HEADER_TOKEN_LIMIT = 96;
export const ADVANCED_SEARCH_BODY_TOKEN_LIMIT = 384;
export const ADVANCED_SEARCH_BODY_TOKEN_OVERLAP = 64;
export const ADVANCED_SEARCH_EXCERPT_CODE_POINT_LIMIT = 240;

export const ADVANCED_SEARCH_RRF_K = 60;
export const ADVANCED_SEARCH_LEXICAL_WEIGHTS = [8, 4, 3, 2, 1, 2] as const;

export const ADVANCED_SEARCH_TOKENIZER_VERSION = '@node-rs/jieba@2.0.1';
export const ADVANCED_SEARCH_TRANSFORMERS_VERSION = '@huggingface/transformers@4.2.0';
export const ADVANCED_SEARCH_CONFIG_HASH = '4563b7e813704609c6f3881c0f1a34ee58de1e43a2dbd7f05890140b9708a741';
