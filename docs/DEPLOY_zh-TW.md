# NestUp 後端重新部署指南（AWS Console，us-east-1）

> 目標：約 1 小時內，用 AWS Console 點選操作把後端（EC2 + RDS + API Gateway）重新架起來，並讓現有的 Amplify 前端接上。
>
> 目前狀態：Amplify 前端、S3 相片 bucket、Cognito user pool **仍存在**；EC2、RDS、API Gateway **已刪除**（沒有快照）。
>
> 全程請確認右上角 Region 是 **US East (N. Virginia) us-east-1**。

## 目錄

0. [事前準備：記下現有資源資訊、建立 Security Groups](#0-事前準備)
1. [(a) 建立 RDS PostgreSQL](#a-建立-rds-postgresqldbt4gmicro)
2. [(b) 建立 EC2 用的 IAM Role](#b-建立-ec2-用的-iam-role)
3. [(c) 啟動 EC2 並執行安裝腳本](#c-啟動-ec2-並執行安裝腳本)
4. [(d) 建立 API Gateway HTTP API](#d-建立-api-gateway-http-api)
5. [(e) 更新 Amplify 環境變數並重新部署](#e-更新-amplify-環境變數並重新部署)
6. [(f) Smoke test 檢查清單](#f-smoke-test-檢查清單)
7. [(g) 省錢：暫停與完全拆除](#g-省錢暫停與完全拆除)
8. [疑難排解](#疑難排解)

---

## 0. 事前準備

### 0-1. 記下現有資源（等等要填進 `server/.env`）

| 要記的值 | 在哪裡找 |
| --- | --- |
| S3 bucket 名稱 | S3 → Buckets → 相片用的 bucket 名稱 |
| Cognito User Pool ID（`us-east-1_xxxx`） | Cognito → User pools → 點進 pool → **User pool ID** |
| Cognito App client ID | 同一個 pool → **App integration**（或 App clients）→ Client ID |

> 可以和 Amplify 的環境變數 `NEXT_PUBLIC_AWS_COGNITO_USER_POOL_ID`、`NEXT_PUBLIC_AWS_COGNITO_USER_POOL_CLIENT_ID` 對照，應該相同。

### 0-2. 建立兩個 Security Group（先建好，RDS 和 EC2 都會用到）

EC2 → 左側 **Network & Security → Security Groups** → **Create security group**

1. **nestup-ec2-sg**
   - VPC：預設 VPC（default）
   - Inbound rules：
     - Custom TCP，Port **3002**，Source **Anywhere-IPv4 (0.0.0.0/0)**（給 API Gateway 呼叫；HTTP API 沒有固定 IP，Demo 用這樣最簡單）
   - **不需要開 22（SSH）**，我們用 Session Manager 連線。
   - Outbound：保留預設（全部允許）。
2. **nestup-rds-sg**
   - VPC：同一個預設 VPC
   - Inbound rules：
     - Type **PostgreSQL**（5432），Source 選 **Custom** → 輸入並選 **nestup-ec2-sg**（只允許 EC2 的 SG，不要開 0.0.0.0/0）
   - Outbound：預設。

---

## (a) 建立 RDS PostgreSQL（db.t4g.micro）

RDS → **Create database**

| 設定 | 選擇 |
| --- | --- |
| Creation method | **Standard create** |
| Engine | **PostgreSQL**（版本選預設的 16.x 或 17.x 即可，RDS 內建 PostGIS） |
| Templates | **Free tier**（若帳號不符合，就選 **Dev/Test** 再手動調以下設定） |
| Availability | **Single-AZ DB instance**（**不要** Multi-AZ） |
| DB instance identifier | `nestup-db` |
| Master username | `postgres`（或自訂） |
| Credentials management | **Self managed**，自己輸入密碼（不要選 Secrets Manager，會多收費）。**密碼避免使用 `@ : / ? #` 等符號**，否則要在連線字串中做 URL encode |
| Instance class | Burstable → **db.t4g.micro** |
| Storage type | **gp3**，**20 GiB** |
| Storage autoscaling | **取消勾選** Enable storage autoscaling |
| Compute resource | **Don't connect to an EC2 compute resource** |
| VPC | 預設 VPC |
| Public access | **No** |
| VPC security group | **Choose existing** → 移除 `default`，只選 **nestup-rds-sg** |
| Database authentication | Password authentication |
| Monitoring | 關閉 **Performance Insights**、關閉 **Enhanced Monitoring** |
| **Additional configuration** → Initial database name | **`nestup`**（一定要填，不然不會自動建立資料庫） |
| Backup retention | **1 day**（Demo 夠用） |
| Encryption | 預設即可 |
| Deletion protection | 不勾（方便之後刪除） |

按 **Create database**，約需 5–10 分鐘。等待期間可以先做 (b)、(c)。

建立完成後，點進 `nestup-db` → **Connectivity & security** → 複製 **Endpoint**（類似 `nestup-db.xxxxxx.us-east-1.rds.amazonaws.com`）。

### 資料庫連線字串（DATABASE_URL）

```
postgresql://postgres:<密碼>@<RDS Endpoint>:5432/nestup?schema=public&sslmode=require
```

### PostGIS 與初始化說明

- Schema 使用 `geography(Point,4326)`，需要 PostGIS。
- 第一個 migration（`server/prisma/migrations/20250203030418_init/migration.sql`）第一行就是
  `CREATE EXTENSION IF NOT EXISTS "postgis";`，RDS 的 master user 具有 `rds_superuser` 權限，所以 **`prisma migrate deploy` 會自動建立 PostGIS**，不需要另外手動執行。
- 若想事先手動確認（選用），在 EC2 上：
  ```bash
  sudo dnf install -y postgresql16
  psql "postgresql://postgres:<密碼>@<RDS Endpoint>:5432/nestup?sslmode=require" -f ~/NestUp/server/prisma/init-db.sql
  ```
  `init-db.sql` 內容就是 `CREATE EXTENSION IF NOT EXISTS postgis;` 並印出 PostGIS 版本。
- **Seed（示範資料）**：安裝腳本加上 `RUN_SEED=1` 會執行 `npm run seed`（讀 `server/prisma/seedData/*.json`）。
  ⚠️ Seed 會**先刪除所有資料表的資料**再寫入，只在全新資料庫或想重置 Demo 時使用。

---

## (b) 建立 EC2 用的 IAM Role

用 IAM Role（instance profile）取代 Access Key；後端在 `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY` 沒設定時，AWS SDK 會自動使用 EC2 的 Role。

### b-1. 建立 S3 最小權限 policy

IAM → **Policies** → **Create policy** → 切到 **JSON**，貼上（把 `YOUR_BUCKET_NAME` 換成實際 bucket 名稱）：

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "UploadPropertyPhotos",
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::YOUR_BUCKET_NAME/properties/*"
    }
  ]
}
```

Policy name：`nestup-s3-upload` → Create policy。

> 後端只會上傳到 `properties/` 前綴，不需要讀取或刪除權限。相片能否公開顯示由 bucket 本身的 bucket policy 決定（之前已設定好，不需要動）。

### b-2. 建立 Role

IAM → **Roles** → **Create role**

1. Trusted entity：**AWS service** → Use case：**EC2** → Next
2. 勾選權限：
   - `nestup-s3-upload`（剛建立的）
   - `AmazonSSMManagedInstanceCore`（讓你能用 Session Manager 從瀏覽器連進 EC2，不用 SSH key）
3. Role name：`nestup-ec2-role` → Create role

---

## (c) 啟動 EC2 並執行安裝腳本

腳本 `scripts/ec2-setup.sh` 針對 **Amazon Linux 2023**。

### c-1. Launch instance

EC2 → **Launch instance**

| 設定 | 選擇 |
| --- | --- |
| Name | `nestup-api` |
| AMI | **Amazon Linux 2023** |
| Architecture | **64-bit (Arm)** 配 **t4g.micro**（較便宜）；或 64-bit (x86) 配 **t3.micro** |
| Key pair | **Proceed without a key pair**（用 Session Manager 連線） |
| Network settings → Edit | VPC：預設 VPC；Subnet：任一；**Auto-assign public IP：Enable** |
| Firewall (security groups) | **Select existing** → **nestup-ec2-sg** |
| Storage | 8 GiB gp3（預設即可） |
| **Advanced details → IAM instance profile** | **nestup-ec2-role** |

按 **Launch instance**。

### c-2. （建議）綁定 Elastic IP

EC2 停止再啟動後 Public IP 會改變，API Gateway 的 URL 就要跟著改。若打算之後會停機/開機，建議：

EC2 → **Elastic IPs** → **Allocate Elastic IP address** → Allocate → 選取該 IP → **Actions → Associate** → 選 `nestup-api` 執行個體。

記下 **Public IPv4 DNS**（EC2 執行個體詳細頁，類似 `ec2-3-xx-xx-xx.compute-1.amazonaws.com`），(d) 會用到。

### c-3. 連進 EC2

EC2 → 勾選 `nestup-api` → **Connect** → **Session Manager** 分頁 → **Connect**。
（若顯示無法連線，等 1–2 分鐘讓 SSM agent 註冊；或確認 IAM role 已掛上，掛上後可能要 Reboot 一次。）

進入後先切換成 `ec2-user`：

```bash
sudo su - ec2-user
```

### c-4. 下載並執行安裝腳本

```bash
curl -fsSL https://raw.githubusercontent.com/weiowo/NestUp/main/scripts/ec2-setup.sh -o ec2-setup.sh
bash ec2-setup.sh
```

第一次執行時，腳本會安裝 git、Node.js 22 LTS、PM2，clone repo，然後因為還沒有 `.env` 而停下來，並幫你建立 `~/NestUp/server/.env`。編輯它：

```bash
nano ~/NestUp/server/.env
```

填入：

```dotenv
PORT=3002
DATABASE_URL="postgresql://postgres:<密碼>@<RDS Endpoint>:5432/nestup?schema=public&sslmode=require"
AWS_REGION=us-east-1
S3_BUCKET_NAME=<bucket 名稱>
COGNITO_USER_POOL_ID=us-east-1_xxxxxxxxx
COGNITO_CLIENT_ID=<app client id>
CORS_ORIGINS=https://<你的 Amplify 網域>
```

> **不要**填 `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`，讓程式用 IAM Role。
> 存檔：`Ctrl+O` → Enter → `Ctrl+X`。

等 RDS 狀態變成 **Available** 後，再執行一次（全新資料庫要放示範資料就加 `RUN_SEED=1`）：

```bash
RUN_SEED=1 bash ec2-setup.sh
```

腳本會：`npm ci` → `prisma generate` → `npm run build`（TypeScript 編譯到 `dist/`）→ `prisma migrate deploy`（含建立 PostGIS）→（選用）seed → 用 PM2 啟動 `dist/src/index.js` → 設定 `pm2 startup` 開機自動啟動 → 用 `curl localhost:3002/` 檢查。

看到 `OK: API is answering on port 3002` 就成功了。

常用指令：

```bash
pm2 status
pm2 logs nestup-api --lines 100
pm2 restart nestup-api
```

**之後更新程式碼**：只要再執行一次 `bash ec2-setup.sh`（不要加 `RUN_SEED=1`，否則會清掉資料）。

> 若要部署尚未合併到 main 的分支：`BRANCH=<分支名> bash ec2-setup.sh`。

---

## (d) 建立 API Gateway HTTP API

Amplify 網站是 HTTPS，瀏覽器不允許呼叫 HTTP 的 API（mixed content），所以用 API Gateway 提供 HTTPS 網址，轉發到 EC2。

API Gateway → **Create API** → **HTTP API** → **Build**

1. **Integrations** → Add integration → **HTTP**
   - Method：**ANY**
   - URL endpoint：`http://<EC2 Public IPv4 DNS>:3002/{proxy}`
   - API name：`nestup-api` → Next
2. **Configure routes**：
   - Method **ANY**，Resource path **`/{proxy+}`**，Integration target 選剛剛的 HTTP integration → Next
3. **Stages**：保留 **`$default`**，Auto-deploy **開啟** → Next → **Create**
4. 建立完成後，複製 **Invoke URL**（例：`https://abc123.execute-api.us-east-1.amazonaws.com`）。

測試：瀏覽器打開 `https://<Invoke URL>/properties`，應回傳 JSON 陣列。

### CORS

後端 Express 只允許 `server/.env` 裡 `CORS_ORIGINS` 列出的來源（逗號分隔，例：`https://main.xxxx.amplifyapp.com`；沒設定時只允許 `http://localhost:3000`），並自動回應 preflight `OPTIONS`。**正式環境一定要設 `CORS_ORIGINS`，否則前端會出現 CORS 錯誤。****建議 API Gateway 的 CORS 先保持空白（不設定）**，讓請求直接透傳給後端處理。

若想在 API Gateway 統一設定（選用）：API → **CORS** → Configure：

- Access-Control-Allow-Origin：`https://<你的 Amplify 網域>`（例：`https://main.xxxx.amplifyapp.com`）
- Access-Control-Allow-Headers：`authorization,content-type`
- Access-Control-Allow-Methods：`GET,POST,PUT,PATCH,DELETE,OPTIONS`
- 設定後 API Gateway 會自行回覆 `OPTIONS`，並覆寫後端的 CORS header。

> 注意：HTTP API 的請求大小上限約 10 MB，上傳相片時單次總大小請控制在此範圍內。
> 如果 EC2 換了 Public DNS（沒綁 Elastic IP 又停機再開），要回到 **Integrations** 修改 URL。

---

## (e) 更新 Amplify 環境變數並重新部署

Amplify → 選 NestUp app → 左側 **Hosting → Environment variables**（或 App settings → Environment variables）→ **Manage variables**

- `NEXT_PUBLIC_API_BASE_URL` = `https://abc123.execute-api.us-east-1.amazonaws.com`（**結尾不要加 `/`**）
- 順便確認 `NEXT_PUBLIC_AWS_COGNITO_USER_POOL_ID`、`NEXT_PUBLIC_AWS_COGNITO_USER_POOL_CLIENT_ID`、`NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN` 都還在。

Save 後，`NEXT_PUBLIC_*` 是**建置時**寫進前端的，所以必須重新建置：
左側選分支（例如 `main`）→ **Redeploy this version**（或 Run build）。等 build 完成（約 3–5 分鐘）。

---

## (f) Smoke test 檢查清單

- [ ] EC2 內：`curl localhost:3002/` 回 `This is home route`
- [ ] 瀏覽器：`https://<Invoke URL>/properties` 回 JSON
- [ ] 打開 Amplify 網址，首頁正常載入，DevTools → Network 中 API 請求打到新的 `execute-api` 網址，沒有 CORS 錯誤
- [ ] **登入**：用 tenant 帳號登入成功；再用 manager 帳號登入成功（若帳號第一次登入，後端會自動在 DB 建立使用者資料）
- [ ] **搜尋 + 地圖半徑**：首頁搜尋城市（例如 seed 資料中的城市，如 Los Angeles）→ `/search` 頁面地圖顯示標記、列表有房源；調整位置/篩選後結果會更新
- [ ] **房源詳細頁**：點進一筆房源，地圖與資訊正常
- [ ] **上傳相片**：以 manager 登入 → **Add New Property** → 填資料並上傳 1–2 張小圖片 → 送出成功 → 在房源列表看到相片
- [ ] S3 bucket 的 `properties/` 底下出現新檔案（確認 IAM Role 有效）
- [ ] （選用）tenant 申請房源 → manager 在 Applications 頁看到申請

---

## (g) 省錢：暫停與完全拆除

### 概略月費（us-east-1，**僅供參考，實際以 AWS 帳單為準**）

| 項目 | 24 小時開著（約） | 停機時（約） |
| --- | --- | --- |
| RDS db.t4g.micro Single-AZ | ~US$12 | US$0 |
| RDS 儲存 gp3 20 GB | ~US$2.3 | ~US$2.3 |
| EC2 t4g.micro（t3.micro 約 US$7.6） | ~US$6 | US$0 |
| EBS gp3 8 GB | ~US$0.7 | ~US$0.7 |
| 公有 IPv4 / Elastic IP（US$0.005/小時） | ~US$3.6 | ~US$3.6（Elastic IP 未使用時仍計費） |
| API Gateway HTTP API | 幾乎 US$0（每百萬請求約 US$1） | US$0 |
| Amplify Hosting、S3、Cognito（少量 Demo 流量） | 約 US$0–2 | 約 US$0–1 |
| **合計** | **約 US$25–28 / 月** | **約 US$7 / 月** |

> 新帳號若有 Free Tier / 抵用金，可能更低。建議到 **Billing → Budgets** 設一個 US$10–20 的預算警示。

### Demo 之間暫停

1. **EC2**：EC2 → 勾選 `nestup-api` → **Instance state → Stop instance**。
   要用時 **Start instance**；PM2 已設定開機自動啟動，API 會自己起來。
   沒綁 Elastic IP 的話，Public DNS 會變，要更新 API Gateway Integration URL。
2. **RDS**：RDS → `nestup-db` → **Actions → Stop temporarily**。
   ⚠️ **RDS 停止最多 7 天後會自動重新啟動**並開始計費。若停超過一週，需要每週回來再停一次（或改用下方「完全拆除」，需要時再依本文件重建並 seed）。
3. 開機順序：先 **Start RDS**（等 Available）→ 再 **Start EC2**。若 EC2 先起來導致 DB 連不上，在 EC2 內 `pm2 restart nestup-api`。

### 完全拆除（避免任何持續費用）

依序：

1. **API Gateway**：選 `nestup-api` → **Delete**
2. **EC2**：Instance state → **Terminate instance**
3. **Elastic IP**：EC2 → Elastic IPs → **Disassociate** → **Release Elastic IP address**（沒 release 會持續收費）
4. **RDS**：`nestup-db` → Actions → **Delete**；可選擇建立 final snapshot（快照會依大小收少量儲存費，約 US$0.095/GB-月），不需要就取消勾選並確認
5. **Security Groups**：刪除 `nestup-rds-sg`、`nestup-ec2-sg`（要等 EC2/RDS 完全刪除後）
6. **IAM**：刪除 Role `nestup-ec2-role`、Policy `nestup-s3-upload`（IAM 本身不收費，清掉比較乾淨）
7. （選用）Amplify app、S3 bucket（先清空再刪）、Cognito user pool —— 這三項目前幾乎不收費，若之後還要 Demo 可以保留
8. 檢查 **Billing → Bills** 與 **EC2 → Volumes / Snapshots**，確認沒有遺留的 EBS volume 或快照

---

## 疑難排解

| 症狀 | 可能原因 / 解法 |
| --- | --- |
| `prisma migrate deploy` 卡住或 `Can't reach database server` | RDS 還沒 Available；`nestup-rds-sg` 沒有允許 `nestup-ec2-sg`；EC2 與 RDS 不在同一個 VPC |
| `password authentication failed` | `.env` 密碼錯；密碼含特殊字元需 URL encode |
| `no pg_hba.conf entry ... no encryption` | `DATABASE_URL` 少了 `sslmode=require` |
| `type "geography" does not exist` | PostGIS 沒建立；用 master user 執行 `server/prisma/init-db.sql` 後再跑 migrate |
| 上傳相片 500，log 有 `AccessDenied` | IAM Role 沒掛到 EC2，或 policy 的 bucket 名稱 / `properties/*` 寫錯 |
| 上傳相片 500，log 有 `Could not load credentials` | EC2 沒有 IAM instance profile（EC2 → Actions → Security → Modify IAM role） |
| API 回 401 | `COGNITO_USER_POOL_ID` / `COGNITO_CLIENT_ID` 與前端不同 pool / client |
| 瀏覽器 CORS 錯誤 | API Gateway CORS 設定的 origin 不符，或 API Gateway 回 503（EC2 沒開機 / port 3002 未開） |
| API Gateway 回 `503 Service Unavailable` | EC2 停機、PM2 沒在跑（`pm2 status`）、`nestup-ec2-sg` 沒開 3002、Integration URL 的 DNS 已變更 |
| 前端仍打舊網址 | Amplify 改環境變數後沒有重新 build |
| `npm ci` / build 時被 kill | 記憶體不足；腳本已自動加 1 GB swap，可重跑一次 |
