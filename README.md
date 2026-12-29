# Cloudy 网易云音乐 · 私人DJ 插件（`netease-aidj`）

配合 [Sarff11/cloudy-aidj](https://github.com/Sarff11/cloudy-aidj)（`1.5.5+` 插件化架构）使用的网易云音乐增强音源插件，基于上游 [nya-owo/cloudy-netease](https://github.com/nya-owo/cloudy-netease) 扩展而来，新增官方 **私人DJ（豆花 / `F793-C2` 原声）** 伴听解读能力与 **36 个官方场景漫游（`SCENE_RCMD`）** 透传。

> 本插件与网易云音乐官方无关，音乐与语音版权归各权利人所有。

## 相比上游插件的新增能力

- **独立插件 ID `netease-aidj`**：不占用官方保留标识 `netease`，不与上游官方网易云插件冲突或被自动覆盖；支持在 Cloudy 中设为**主平台**，完整保留歌单、喜欢、每日推荐、心动模式、听歌识曲、云盘上传、私信与一起听等全部功能。
- **`cloudy.extensions.companion: 1` 扩展**：
  - `cloudy.companion.verify`：调用网易云 Android EAPI `/api/aidj/audio/timbre/get` 核验账号下存在正版「豆花（`F793-C2`）」音色，严禁降级或替换其他音色。
  - `cloudy.companion.intros`：调用 `/api/aidj/audio/rcmd/info`（Android `9.3.50`，`interface3.music.163.com`）按 8 首分片批量获取单段/多段豆花前奏解读音频，严格校验 `timbreKey === "F793-C2"` 与可信网易云 HTTPS 音频域名；15 分钟会话级音色缓存在退出登录时自动清零。
- **36 个官方场景漫游透传**：`cloudy.radio.fm` 支持 `SCENE_RCMD:<subMode>` 格式，直连网易云官方个性化场景漫游接口。

## 在 Cloudy 中安装

> 需配合 [Sarff11/cloudy-aidj](https://github.com/Sarff11/cloudy-aidj)（`1.5.5-preview.5` 及以上）使用以启用前奏叠混引擎与私人DJ 开关 UI（上游通用伴听能力提案见 [nya-owo/cloudy#689](https://github.com/nya-owo/cloudy/issues/689)）。

1. 打开 Cloudy → **设置 → 插件**（或首次启动的「添加音源」页点击 **添加其他插件…**）。
2. 输入仓库地址 **`Sarff11/cloudy-netease-aidj`** 在线安装（或前往 [Releases](https://github.com/Sarff11/cloudy-netease-aidj/releases/latest) 下载 `cloudy-netease-aidj-v*.zip` 本地导入）。
3. 授权启用 **网易云音乐 · 私人DJ**，点击 **设为主平台** 并扫码或导入 Cookie 登录网易云账号。
4. 点击播放栏、正在播放页或私人 FM 页中的 **私人DJ** 图标即可开启全模式豆花前奏解读。

## 权限说明

在原版网易云插件网络权限基础上仅新增 `interface3.music.163.com`（用于官方私人DJ 音色核验与前奏解读元数据拉取），无进程执行权限；签名音频 URL 仅在内存中短期使用，不写入插件持久化存储。

## 隐私与数据说明

- 私人 DJ 语音链接与解码后的音频仅保存在内存中，不写入磁盘、插件持久化存储、听歌历史或会话文件；15 分钟音色缓存在退出登录或切换账号时立即清空。
- 只直连网易云官方接口与可信音频域名（`*.music.126.net`、`*.music.163.com`），没有第三方中转服务器，不收集、不上传任何用户数据。
- 接口失败时状态码（如 `code=503`）会出现在错误提示中，但不会包含 Cookie 或令牌。

## 本地构建与测试

需要 Node.js 22+ 与 pnpm 12：

```sh
pnpm install --frozen-lockfile
pnpm run check
```

`pnpm run check` 会依次执行 TypeScript 类型检查、ESLint、Prettier 格式检查、构建单文件模块 `dist/plugin/index.js`、全部 223 项插件与工具测试（含 `tests/aidj.test.ts`），以及确定性 ZIP 打包和解包复测，产物位于 `dist/release/`。

### 协议维护

私人 DJ 使用的所有 Android EAPI 参数（`appVer`、请求头、接口路径、批量大小、可信音频域名等）集中在 [`src/constants.ts`](src/constants.ts) 的 `AIDJ_CONFIG`。网易云调整协议时，只需改这一处再发一个版本。

## 贡献者

- [OpenAI Codex](https://openai.com/codex/) 核对了[插件清单](plugin.json)，补充了[私人 DJ 音色校验测试](tests/aidj.test.ts)的入口。

## 许可

[AGPL-3.0-or-later](LICENSE)
