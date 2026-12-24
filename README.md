# Zenyf · Cloudflare 正式版

一个 Worker 加一个 D1 数据库，和 Mantab 的做法一样。网页、logo 和现有资料都打包在 `dist/worker.js` 这一个文件里。

## 在新的 Cloudflare 户口部署（大约 5 分钟）

1. **登入新户口**：打开 dash.cloudflare.com，用新户口登入。第一次打开 Workers & Pages 时，Cloudflare 会请你选一个 workers.dev 子域名（例如 `zenyf`），你的网址就会是 `https://zenyf.<子域名>.workers.dev`。
2. **建数据库**：Storage & Databases → D1 → Create → 名字填 `zenyf` → Create。
3. **建 Worker**：Workers & Pages → Create application → Create Worker → 名字填 `zenyf` → Deploy。
4. **贴代码**：打开这个 Worker → Edit code → 把左边原本的代码全部删掉 → 贴上 `dist/worker.js` 的全部内容 → Deploy。
5. **绑数据库**：Worker → Settings → Bindings → Add → D1 database → Variable name 填 `DB`（一定要大写）→ 选 `zenyf` → Save / Deploy。
6. **第一次登入**：打开网址，用户 ID 输入 `DEV`，密码和 Claude 版的一样。登入后点右上角的人像按钮，给自己设一个用户 ID 和 6 位数密码。

第一次打开时，系统会自己建表，并放进打包时的资料：27 个工人、4 个工地、16/12 和 17/12 的排班，以及你的 DEV 账号。

## 大家怎么开始用

1. 把网址发给大家。第一次用的人按 **“还没有账号？注册”**，填写：
   - 全名（依身份证）
   - 自己喜欢的用户 ID
   - 6 位数密码
   - 电话和生日
2. GM 或 DEV 到 **“人员”页最上面的“等待批准的注册”**，选好他是谁再按“批准”：
   - 系统会按名字自动猜对应的工人（例如 Muhammad Wafi bin Osman → Wafi），GM 看一下对不对就好；
   - 也可以批准为新工人、新 PM、新 Admin 或新 GM。
3. 批准后，他就能用 **用户 ID 和 6 位数密码** 登入。不在名单上的外人注册了也登入不了。

## 个人资料（右上角人像按钮）

- **自己可以改：** 用户 ID、电话、生日、电邮、紧急联络人和电话、密码。改用户 ID 或密码时要先输入现在的密码。
- **只有 GM 能改：** 身份证全名和显示名字（排班和 WhatsApp 里用的名字）。
- **其他人看不到：** 工人看不到别人的电话、身份证全名和生日。

## 指纹 / 面容登入（Passkey）

- 登入后，在个人资料里按 **“在这台设备启用指纹 / 面容”**，手机会请他验证一次指纹或脸。
- 以后在登入页按 **“用指纹 / 面容登入”** 就能进去，不用输入 ID 和密码。
- 指纹和脸部资料只留在他自己的手机里，服务器只保存一个用来验证的公钥。
- 支持 iPhone（Face ID / Touch ID）、Android（指纹 / 脸部解锁）、Windows Hello 和 Mac Touch ID。
- 换手机后要在新手机上再启用一次。如果以后改用自己的域名，大家也要重新启用一次，因为 Passkey 是绑定网址的。

## 谁能做什么（由服务器检查）

| 身份 | 能看 | 能改 |
|---|---|---|
| DEV | 全部 | 全部，也是唯一能建或改 DEV 账号的人 |
| GM | 全部（包括工钱） | 全部，包括批准注册；不能删除或改动 DEV |
| PM | 排班、出勤、工地、人员（看不到工钱和日薪） | 只能安排自己负责的工地；可以新增工人或工地，但日薪是 0，要由 GM 来设 |
| Admin | 排班、出勤、人天（看不到工钱） | 不能改任何东西 |
| 工人 / 主管 | 自己的工作、同组名单、自己的出勤和资料 | 只能打卡和改自己的资料 |

其他保护：
- 密码在服务器上用 PBKDF2 加盐保存，网页拿不到。
- 同一个 ID 连续输错 8 次锁 10 分钟。
- 同一个网络 1 小时内最多注册 5 次。
- 登入有效期 30 天。

## 改代码后重新打包

改 `src/index.html`（网页）或 `src/server.js`（服务器）后，运行 `python3 build.py`，再把新的 `dist/worker.js` 贴到 Cloudflare。资料在 D1 里，重新部署不会丢。

## 本地测试（可选，需要 Node 22 以上）

`node test/dev.mjs test.db` 之后打开 http://localhost:8787。`test/api_test.mjs` 和 `test/api_test2.mjs` 是各身份的权限测试。

## 用 wrangler 部署（可选）

先运行 `npx wrangler d1 create zenyf`，把得到的 `database_id` 填进 `wrangler.toml`，再运行 `npx wrangler deploy`。

