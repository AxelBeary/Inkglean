# 拾绘发布版使用指南

自己在电脑上管理约稿，选单画师桌面端 0.3.0，不需要域名。要让客户用浏览器访问网站，选 Windows 服务器端 1.3.0；熟悉 Node 或 Docker 的管理员也可以选含脚本安装包。

## 下载后先做两件事

**1. 核对 SHA256。** 每个 Release 都带 `SHA256SUMS-v<版本>.txt`。在 PowerShell 里运行：

    Get-FileHash .\Inkglean-Windows-Server-x64-v1.3.0.exe -Algorithm SHA256

把输出和清单里同一行的值对比，一致再运行。

**2. 认得“未知发布者”提示。** 本项目不做 Authenticode 代码签名，Windows 首次运行会提示“Windows 已保护你的电脑”或“未知发布者”。确认文件来自本仓库 Release、且 SHA256 一致后，点“更多信息 → 仍要运行”。Windows 11 若启用了 Smart App Control，可能直接拦截未签名程序——不要为此关闭系统防护，可改用 Docker / 脚本安装包，或按仓库源码自行构建。

## Windows 网站：先在本机完成设置

双击 `Inkglean-Windows-Server-x64-v1.3.0.exe`。它自带运行时，不需要安装 Node.js 或 npm，也不会注册为 Windows 服务。首次启动后打开 `http://localhost:3000/setup`；在资源管理器地址栏输入 `%LOCALAPPDATA%\InkgleanServer`，用记事本打开其中的 `server.env`，取 `SETUP_TOKEN` 完成向导。这个文件还存有会话密钥，不要分享或截图。

要改端口或正式域名，先在启动窗口按 Ctrl+C 正常停止，编辑 `server.env`，再双击同一个 EXE。默认只监听本机，后文两种反代方案均无需放开监听地址。数据库在 `data`、用户文件在 `uploads`；备份时停服并保留这两个目录及 `server.env`。电脑关机或休眠时，网站无法访问。

运行服务器程序，在浏览器打开启动时显示的地址，按向导完成首次设置并设置管理员。不要把安装口令或带 token 的设置链接发给客户。下文假定本机端口是 3000；如果你的启动端口不同，请替换示例中的 3000。

在 Windows PowerShell 运行：

    curl.exe -f http://127.0.0.1:3000/api/health

应成功返回，再用浏览器检查首页。本机不通就先查服务器的启动输出，不要从修改 DNS 开始。

### 有公网入口：用 Caddy 做 HTTPS 反代

把自己的域名解析到入口机器；只给网站入口开放 TCP 80、443（含证书签发），不要把 3000 映射到公网。若 Caddy 与 Windows 网站在同一台机器，把下面内容保存为 Caddyfile，将域名换成自己的：

    art.example.com {
        reverse_proxy 127.0.0.1:3000
    }

在配置目录先运行 `caddy validate --config Caddyfile`，首次启动运行 `caddy run --config Caddyfile`。已有反代时沿用它，别再起第二个进程抢占 80/443。Docker 示例中的 web:3000 是容器网络地址，不适用于 Windows 同机反代。

### 家里没有公网 IP：用 VPS + frp

请求路径：客户 HTTPS → VPS 上的 Caddy → VPS 回环端口 13000 → frp 隧道 → Windows 本机 3000。域名解析到 VPS。两端使用支持 TOML 的同版 frp。

**VPS 上的 frps.toml：**

    bindPort = 7000
    proxyBindAddr = "127.0.0.1"
    auth.method = "token"
    auth.token = "REPLACE_WITH_YOUR_RANDOM_TOKEN"
    transport.tls.force = true
    allowPorts = [{ single = 13000 }]

**Windows 上的 frpc.toml：**

    serverAddr = "tunnel.example.com"
    serverPort = 7000
    auth.method = "token"
    auth.token = "REPLACE_WITH_YOUR_RANDOM_TOKEN"
    transport.tls.enable = true

    [[proxies]]
    name = "inkglean-web"
    type = "tcp"
    localIP = "127.0.0.1"
    localPort = 3000
    remotePort = 13000

两端替换为同一个新生成的长随机口令；tunnel.example.com 换成 VPS 的地址。VPS 放行 frpc 连接所需的 TCP 7000（有固定来源 IP 时限制来源）；不要对公网开放 13000。VPS 运行 `frps -c frps.toml`，Windows 在 frpc 所在目录运行 `.\frpc.exe -c frpc.toml`。先在 VPS 上运行 `curl -f http://127.0.0.1:13000/api/health`，成功后将 VPS 上 Caddy 的上游设为 `127.0.0.1:13000`。Windows 电脑休眠或 frpc 退出都会让外站中断。

### 正式域名和验证

在服务端生产配置中设置以下两项，然后重启服务。第一项是域名，不带协议或端口；第二项是浏览器看到的完整来源。注册通行密钥之前选定长期域名。

    WEBAUTHN_RP_ID=art.example.com
    WEBAUTHN_ORIGIN=https://art.example.com

当上述回环代理是唯一入口时，可设置 TRUST_PROXY=127.0.0.1。不要为了修登录而信任所有代理。手机关闭 Wi-Fi，用移动网络打开 HTTPS 首页，检查登录及健康接口。返回 502 时依次检查 Windows 本机、VPS 回环、公网域名；证书错误先查 DNS 和 80/443，健康正常但通行密钥失败先查来源设置。

## 脚本安装包：安装与日常维护

完整解压到固定目录。Windows 原生安装双击 install.bat，平日用“启动网站.bat”；Linux/macOS 有 Node.js 时可运行 `node install.mjs`。查看安装选项：`node install.mjs --help`。

**Linux + Docker Compose**：先进入解压目录，再执行下面命令。ink 是可选的 Linux 快捷命令，不是 Windows EXE 的命令。

| 目的 | 命令 |
| --- | --- |
| 不安装快捷命令，先看看状态 | `bash scripts/menu.sh status` |
| 安装快捷命令到 /usr/local/bin/ink | `sudo bash scripts/install-shortcut.sh` |
| 打开交互菜单 | `sudo ink` |
| 查看状态、自检 | `sudo ink status`、`sudo ink doctor` |
| 查看最近 80 行容器日志 | `sudo ink logs 80` |
| 备份、列出备份、核验 | `sudo ink backup`、`sudo ink backups`、`sudo ink verify` |
| 移除快捷命令（不卸载网站） | `sudo bash scripts/install-shortcut.sh --uninstall` |

升级前保留配置、数据库备份和上传目录，另存到其他设备并在隔离目录试恢复。不要只复制运行中的 SQLite 主文件，也不要直接覆盖唯一的数据副本。ZIP 解压目录不是 Git 仓库，不要使用依赖 git pull 的更新流程。
