/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** 构建时指定：发布资源的 GitHub Release 下载地址（以 / 结尾），运行时把它当作最后的兜底来源；见 scripts/web-assets.mjs publish */
  readonly VITE_ASSETS_RELEASE?: string;
}
