# MDSI — Free VM Deployment Guide (Oracle Cloud Always Free / Google Cloud Free Tier)

本專案專為免費雲端主機設計，採用 **Node.js 22 + 內建 SQLite (WAL) + 自動 WebP 圖片壓縮 (`sharp`) + Caddy 自動 HTTPS**，整體記憶體佔用約 **70–120 MB**，可穩定執行於 **Oracle Cloud Always Free VM** 或 **Google Cloud 免費 `e2-micro` VM**，所有活動文章與照片皆儲存在單一 `./data` 資料夾，零額外雲端月費。

---

## 方案比較：Oracle Cloud vs. Google Cloud 免費 VM

| 項目 | Oracle Cloud Always Free (推薦) | Google Cloud Always Free (`e2-micro`) |
| :--- | :--- | :--- |
| **免費規格** | ARM Ampere A1 (最多 4 OCPU / 24 GB RAM) 或 AMD `E2.1.Micro` (1 GB RAM) | `e2-micro` (2 shared vCPU / 1 GB RAM)，限 `us-west1`、`us-central1`、`us-east1` |
| **免費磁碟空間** | 最多 **200 GB** Block Storage（非常適合長期存放大量活動照片） | **30 GB** Standard Persistent Disk（經 WebP 壓縮可存放上萬張活動照片） |
| **免費外網流量** | 每月 **10 TB** | 每月 **1 GB**（北美/非中澳區域） |
| **適用架構** | 本專案 `Dockerfile` 同時支援 ARM64 與 x86_64 | 本專案 `Dockerfile` 原生支援 x86_64，且內含記憶體上限與 2 GB swap 安全機制 |

---

## 快速部署步驟（兩大雲端通用）

### 1. 建立免費 Ubuntu 24.04 VM 並開放 Port 80 / 443

- **Oracle Cloud (OCI)**：
  1. 建立 Compute Instance，選擇 **Ubuntu 24.04 Minimal**（`VM.Standard.A1.Flex` 選 1 OCPU / 6 GB RAM 或 `VM.Standard.E2.1.Micro`）。
  2. 前往 **VCN → Security Lists → Ingress Rules**，新增兩條規則允許來源 `0.0.0.0/0` 的 TCP Port **80** 與 **443**。
- **Google Cloud (GCE)**：
  1. 建立 Compute Engine VM，區域選擇 **`us-west1` (Oregon)**、**`us-central1`** 或 **`us-east1`**。
  2. 機器類型選擇 **`e2-micro`**，開機磁碟選擇 **Standard persistent disk (30 GB)**、**Ubuntu 24.04 LTS**。
  3. 勾選 Firewall：**Allow HTTP traffic** 與 **Allow HTTPS traffic**。

### 2. 設定網域 DNS (`joinmdsi.org`)

前往您的網域 DNS 管理後台，將 `joinmdsi.org` 的 `A` 紀錄指向這台 VM 的 Public IP（若有 `www`，新增 `CNAME` 指向 `joinmdsi.org`）。

### 3. SSH 進入 VM 並執行一鍵安裝

```bash
git clone https://github.com/yotempo/joinmdsi.git
cd joinmdsi
chmod +x deploy/setup-vm.sh
./deploy/setup-vm.sh
```

安裝腳本會自動完成：
1. 建立 2 GB Swap（確保 1 GB RAM VM 絕不 OOM）
2. 安裝 Docker 與 Docker Compose
3. 開放 Ubuntu 本機防火牆 Port 80 / 443（特別針對 Oracle Cloud Ubuntu 預設 iptables 規則）
4. 互動建立 `.env`（設定管理者帳號、密碼與隨機 Session Secret）
5. 啟動 `mdsi-web` 與 `caddy`（自動向 Let's Encrypt 申請並續簽 `https://joinmdsi.org` SSL 憑證）

---

## 日常管理與備份

- **後台網址**：`https://joinmdsi.org/admin`
  - 新增 / 編輯 / 發佈過去活動 Recap（標題、日期、地點、分類標籤、重點摘要、講者名單、Luma / LinkedIn 連結）
  - 拖曳批次上傳多張活動照片（系統自動壓縮為高速 WebP、產生縮圖並自動清除 EXIF GPS 隱私資訊）
  - 一鍵設定封面照片與每張照片圖說
  - 檢視社群成員提交的講者 / 場地主辦提案
  - 隨時更新 Luma / LinkedIn 連結或開啟首頁頂部活動公告橫幅
- **單指令完整備份（SQLite 資料庫 + 全部活動照片）**：
  ```bash
  tar -czf mdsi-backup-$(date +%F).tar.gz ./data .env
  ```
- **更新程式碼**：
  ```bash
  git pull && sudo docker compose up -d --build
  ```

---

## 本機開發測試

```bash
npm install
npm run dev
# 前台：http://localhost:8080
# 後台：http://localhost:8080/admin （開發環境預設帳密：admin / mdsi-admin-2026）
```
