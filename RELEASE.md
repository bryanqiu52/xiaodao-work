# 发版流程

> 这份是**给自己看的操作手册**。README 给外人看，这份给"要发版的人"看。
> 一次配好之后，日常发版只走「日常发版」那一节。

## 这条链子长什么样

```
改代码 → 本地跑通 → 改版本号 → 写更新日志 → 生成 release 说明
   → commit + 打 tag → push
   → GitHub Actions 自动：装环境 → 构建 → 出安装包 + 签名
   → 建 Release（草稿）→ 人确认后发布
   → 用户软件每天查一次 Releases → 比当前版本新 → 弹窗提示 → 一键更新
```

## 一次性准备（只做一次）

### 1. 仓库

- 仓库：`https://github.com/bryanqiu52/xiaodao-work`（**公开**）
- 许可证：MIT
- 注意：用户名以后要是改成品牌名，GitHub 会自动跳转旧地址，
  **已经装出去的老版本照样能查到更新**；但代码里那个常量要跟着改（见下）

### 2. 更新签名密钥（**唯一的不可逆步骤**）

自动更新要能验证"这个包确实是本项目发的、没被人换过"，所以要有签名密钥。

**当前这把密钥是 2026-11-09 换的，不带密码**（当时还没有用户，换密钥没有代价）。

```powershell
# 在项目根目录跑。`--ci` = 不弹密码提示，`-f` = 覆盖同名文件
npm run tauri signer generate -- -w "$env:USERPROFILE\.tauri\xiaodao-work.key" -f --ci
```

它会产出两个东西：

| | 是什么 | 放哪 |
|:--|:--|:--|
| `xiaodao-work.key` | **私钥**，用来签名，绝不能泄露 | ① GitHub Secrets ② 你的密码管理器 ③ 另一处离线备份 |
| `xiaodao-work.key.pub` | **公钥**，写进 `tauri.conf.json` 的 `plugins.updater.pubkey` | 进仓库，公开的 |

**⚠️ 私钥丢了会怎样**：以后发出去的包**永远无法被自动更新**，
已经装了的老用户只能手动重装一次才能回到更新链路上。密钥能重新生成，但新旧对不上。
所以存三份，别只放本地。

`*.key` 已经在 `.gitignore` 里 —— **任何情况下都别把它提交上去**。
私钥只进 GitHub 的加密 Secrets：网页上看不到明文，仓库代码里也没有。

**本地出包也要带着它。** 打开 `createUpdaterArtifacts` 之后，`tauri build` 会要求签名密钥 ——
没设就**直接失败**（这是故意的：签不出名的包一旦发出去，用户端校验不过、装不上）。
所以本地每次出包前先设上：

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content "$env:USERPROFILE\.tauri\xiaodao-work.key" -Raw).Trim()
npm run tauri:build
```

（`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` **别设**：密钥本来就没密码，而在 PowerShell 里
`$env:XXX = ""` 等于**删掉**这个变量，CLI 于是以为没给密码、卡在
`Decrypting updater signing key, expect a prompt for password` 那行等输入（2026-12-09 实测卡了 7 分钟）。
这条命令是后台跑的，没人能敲密码。真需要补签就单签一刀：

```powershell
npx tauri signer sign -f "$env:USERPROFILE\.tauri\xiaodao-work.key" --password= --app-version 1.5.0 `
  "src-tauri\target\release\bundle\nsis\xiaodao_work_1.5.0_x64-setup.exe"
```

`--password=`（等号形式）才传得进空值；`-p ''` 会被 PowerShell 吞掉，`-p` 单独给会报缺参数。）

（第一行读的是私钥文件的**内容** —— 给它文件路径不认，构建会报 `no private key`。）

### 3. GitHub Secrets

仓库 → Settings → Secrets and variables → Actions，**只需要一条**：

| Name | Value |
|:--|:--|
| `TAURI_SIGNING_PRIVATE_KEY` | 私钥文件的全部内容 |

用**文件直接喂进去**，别手动复制粘贴 —— 贴的时候容易把 UTF-8 BOM 一起带进去
（CI 会报 `Invalid symbol 239, offset 0`，而本机文件其实是干净的）：

```bash
# 在 Git Bash 里跑（PowerShell 不支持 < 输入重定向）
gh secret set TAURI_SIGNING_PRIVATE_KEY --repo bryanqiu52/xiaodao-work < "C:/Users/123/.tauri/xiaodao-work.key"
```

密钥不带密码，**不需要** `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`；
流水线里那行显式写成空字符串，避免 CLI 弹交互提示把 CI 卡住。

CI 靠这条给安装包签名 —— 少了它，构建会失败（这是故意的：**签不出名的包别发**）。

## 日常发版

### 第 1 步：改版本号（**六处，漏一处就出鬼**）

| 文件 | 字段 |
|:--|:--|
| `package.json` | `"version"` |
| `src-tauri/tauri.conf.json` | `"version"` |
| `src-tauri/Cargo.toml` | `version` |
| `src-tauri/Cargo.lock` | 只改 `name = "xiaodao_work"` 下面那处（**别误改依赖里的同名版本号**） |
| `src/core/constants.ts` | `APP_VERSION`（标题栏和「设置 → 关于」都读它） |
| `src/components/settings/AboutPanel.vue` | `CHANGELOG` 最前面加一条 |

版本号规则（语义化，别跳）：

- **补丁位** `1.1.1 → 1.1.2`：修 bug、改文案、调样式
- **次版本** `1.1.2 → 1.2.0`：加功能
- **主版本** `1.2.0 → 2.0.0`：改数据结构、老用户要手动做什么才能升级

### 第 2 步：写更新日志

改 `AboutPanel.vue` 里 `CHANGELOG` 数组的**最前面**加一条：版本号、日期、`items`。

**只写用户能感知到的变化。** 重构、加注释、改构建脚本不进这里 ——
用户翻更新日志是想知道"我升级能得到什么"，写内部细节就是噪音。

### 第 3 步：生成 release 说明

新建 `docs/releases/v<版本号>.md`（**文件名必须和 tag 一致**，比如 tag 是 `v1.1.2` 就写 `v1.1.2.md`）。

内容 = 给用户看的版本说明，跟更新日志同源但更完整些：
开头一句话概括这一版的重点，然后分组列变化，最后写"升级要注意什么"（如果有）。

CI 会拿这个文件当 GitHub Release 的正文 —— **不用在网页上手打**。

**它同时也是应用内「有新版本」那段说明的来源。** `latest.json` 里的 `notes` 由
`tauri-action` 的 `releaseBody` 抄过去，所以流水线现在是**打包前**先读这个文件、
再交给 `releaseBody`（2026-12-10 改的）。以前是打完再用 `gh release edit --notes-file` 覆盖正文，
结果页面正文对了、`notes` 还是占位那句「⚠️ 这份说明还没写」——1.4.0 和 1.5.0 都中过，
用户点检查更新看到的就是那句。**别把读文件那步挪到打包后面。**

### 第 3 步的另一半：更新检查读的 `latest.json`

客户端查更新读的是 Release 资产里的 `latest.json`（最新版是哪版、签名是什么）。
**`tauri-action` 会自动生成并上传它**，草稿里能直接看到 `latest.json`、
安装包和 `.sig` 三个文件，不用手工拼（下面的 BOM 检查只在手工改过它之后才需要做）。

两个硬性要求：

1. **必须无 BOM**。PowerShell 5.1 的 `Set-Content -Encoding UTF8` 写的是**带 BOM** 的 UTF-8
   （前 3 字节 `239,187,191`），客户端会报 `error decoding response body` ——
   把"文件坏了"报成"网络不通"，排查方向会被带断。
   用 `[System.IO.File]::WriteAllBytes()` 写，或
   `WriteAllText($p, $s, [System.Text.UTF8Encoding]::new($false))`
   （`-Encoding utf8NoBOM` 是 PowerShell 7 才有的）。
2. 上传同名文件要加 `--clobber`，否则因重名失败：
   `gh release upload v<版本号> <latest.json> --clobber`

**发完必回验**（本地那份对没用，得验线上的）：

```powershell
gh release download v<版本号> --pattern "latest.json" --dir <临时目录> --clobber
```
看拉回来那份的前 3 字节是不是 `123,13,10`（`{`）。

### 第 4 步：提交、打 tag、推

```powershell
cd "<项目目录>"
git add -A
git commit -m "release: v1.1.2"
git tag -a v1.1.2 -m "release: v1.1.2"
git push origin main
git push origin v1.1.2
```

**两个坑**：
- `git tag vX`（轻量 tag）+ `git push --follow-tags` **不会把 tag 推上去**，CI 压根不触发。
  要么打 `-a` 附注 tag，要么像上面那样显式推 tag；推完用
  `git ls-remote --tags origin v1.1.2` 确认远程真的有。
- 在这个 WorkBuddy 会话里推 GitHub 要用系统 Git
  （`"/c/Program Files/Git/cmd/git.exe"`），自带的 PortableGit 会报证书吊销错误。

只改了流水线、不想动 tag 时，也可以手动触发并填 tag 重跑：
`gh workflow run release.yml --repo bryanqiu52/xiaodao-work --ref main -f tag=v1.1.2`

推上去之后 GitHub Actions 自动开跑（约 5–10 分钟）。

### 第 5 步：确认并发布

去仓库的 **Actions** 看构建有没有绿；绿了之后到 **Releases** 会看到一个**草稿**：

- 检查安装包在不在、说明文字对不对
- 顺手把安装包在一台干净环境（或换个目录）装一次，确认能打开
- 没问题点 **Publish release**

**草稿状态对用户不可见** —— 更新检查读的是"已发布的最新版"，所以草稿期间没人会被更新到。
这是故意的：宁可晚一步，不要发出去一个装不上的包。

## 出事了怎么办

| 情况 | 怎么办 |
|:--|:--|
| 构建红了 | 看 Actions 日志。90% 是 Secrets 没配、或 `docs/releases/vX.md` 文件名和 tag 对不上 |
| 发出去才发现有问题 | **不要删 Release**（已经有人更新了）。改代码、升版本号、发下一版，在说明里写清修了什么 |
| 只是说明写错了 | Releases 里点编辑改正文，不影响更新链路 |
| 更新检查报 `error decoding response body` | 九成是 `latest.json` 带了 BOM（网络是好的，是文件坏了）。去掉 BOM、`--clobber` 重传、拉回来验前 3 字节，见第 3 步那一节 |
| 私钥丢了 | 生成新的，把新公钥写进 `tauri.conf.json` 发一版。**老用户要手动重装一次**才能回到自动更新 —— 这就是为什么私钥要存三份 |

## 发布前自检（每次过一遍）

- [ ] 版本号**六处**都改了，且一致
- [ ] `CHANGELOG` 加了条目，`docs/releases/vX.Y.Z.md` 建了，**文件名和 tag 一致**
- [ ] `git status` 里没有意外文件（尤其别把 `.key`、`data/`、`待办.json` 加进来）
- [ ] 本地 `npm run tauri:dev` 起来跑一遍要改的那几个地方
- [ ] 本地出包前设好了 `TAURI_SIGNING_PRIVATE_KEY`（不设会构建失败，见上面那节）
- [ ] 本地 `npm run tauri:build` 能出包，装完启动确认「设置 → 关于」里的版本号是新版本号
- [ ] 线上那份 `latest.json` **无 BOM**（拉回来验前 3 字节是 `123`），签名与 `.sig` 一致

## 代码里那两个常量（改名时只改这处）

- GitHub 地址：`src/core/constants.ts` 的 `GITHUB_OWNER` / `GITHUB_REPO`
- 更新检查读的就是它拼出来的 `/releases/latest` 接口

用户名或仓库名改了，只改这里 + `README.md` 里的链接。
