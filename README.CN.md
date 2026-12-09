# 情侣心愿 (Couple Wish)

[English Version](README.md)

一款完全由单身狗基于对爱情的美好幻想做出的工具。目标是让情侣关系更加自然平等地发展。希望大家都能拥有一段甜甜的、健康的亲密关系。

![demo-cn](https://drive.msbank.icu/webdav/couple-wish/demo-cn.webp?t=1123s-tfqpm0)

## 主要功能

- **伴侣配对**：创建帐户并使用唯一代码与伴侣安全配对连接。
- **许愿及愿望清单**：写下心愿，设定预计时间、费用、分类和优先级。
- **实现与记录**：为伴侣实现愿望，并留下图片、视频或文本记录，保存珍贵的恋爱回忆。未实现愿望时默认隐藏信息，保留一些神秘感。
- **回忆墙**：可以查看在实现愿望过程中留下的所有视频和照片，支持将一部分视频和照片隐藏，只在回忆墙里留下最美丽的瞬间。
- **心里话空间**：情侣专属的心里话板块。你可以给对方发一段文字或图片视频，设置对方必须为你实现足够多的愿望（时长要求）后才能解锁查看。
- **统计数据**：查看双方付出的统计。默认隐藏自己的付出板块，需要手动确认才能查看，鼓励大家更多地关注对方为自己付出了多少。
- **备份与导入**：轻松导出和导入心愿、回忆日志、媒体文件和心里话记录。导出的内容携带密码，导入前系统将校验当前数据库是否存在双方的邮箱，保障数据安全。
- **密码恢复**：请求您的伴侣进行协助或使用恢复密钥。
- **安全设计**：系统没有后台和管理员，这意味着想要获取用户的信息，需要较高的技术门槛。
- **多语言支持**：完全支持英文和中文切换。

## 快速体验

如果您使用 64 位的操作系统，可前往[发布页面](https://gitlab.com/lains-public/couple-wish/-/releases)直接下载可执行程序快速体验。

## 快速部署

部署该应用程序最简单的方法是使用 Docker Compose。

1. 克隆代码库。
2. (可选但推荐)将 `.env.example` 重命名为 `.env`，并在其中填写您的配置。
2. 运行 `docker-compose up -d`。
3. 服务器将在端口 `80` 上启动。您可以在浏览器访问 `http://localhost` 进入系统。
4. MySQL 数据库将在 `localhost:3306` 上运行。

## 安全提醒

尽管提供了非常方便的部署方式，但是在部署到公网服务器上时，我仍然非常推荐你做一些安全措施：

1. 在 .env 中配置强密码，特别是数据库密码和 Token 密钥，并花 5 分钟配置一下 [Cloudflre Turnstile](https://developers.cloudflare.com/turnstile/get-started/#implementation) 免费的人机认证。
2. 建议把域名托管到 Cloudflare 并开启流量代理，以获得免费的 HTTPS 加密和全球 CDN 服务。

## 非容器化部署

1. 确保已安装 Node.js 和运行中的 MySQL 实例。
2. 将 `.env.example` 复制一份并重命名为 `.env`，然后根据情况修改配置。
   ```text
   DB_HOST="your_db_address"                     # 数据库地址
   DB_USER="your_db_user"                        # 数据库用户
   DB_PASSWORD="your_db_password"                # 数据库密码
   DB_NAME="your_db_name"                        # 数据库名称
   JWT_SECRET="your_jwt_key"                     # 身份认证的加密密钥
   BACKUP_PASSWORD="your_secure_backup_password" # 备份包的解压密码

   VITE_TURNSTILE_SITE_KEY="your_cloudflare_turnstile_sitekey"  # (可选)Cloudflare Turnstile 站点密钥
   TURNSTILE_SECRET_KEY="your_cloudflare_turnstile_secret_key"  # (可选)Cloudflare Turnstile 密钥
   ```
3. 运行 `npm install` 安装所有依赖。
4. 运行 `npm run dev` 启动开发服务器。数据库和相关的表会在启动时自动创建。

## 许可证

本项目基于 Apache License 2.0 协议开源。

### 致谢

本项目的部分代码由 `Gemini 3.1 Pro Preview` 协助构建。

## 作者主页

- 个人网站：[https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)
