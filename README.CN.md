[English Version](README.md)

### 🌟 版本说明
这是 Couple-Wish 的**本地桌面客户端版本**。
与 main 分支不同，此版本底层使用 SQLite 数据库，**无需配置和安装任何数据库环境**，开箱即用，数据均保存在本地，适合小范围体验使用。

### 🚀 如何使用
1. 在最新[发布页面](https://github.com/lainso/Couple-Wish/releases/latest)中的 `Assets` 里下载适用于您的操作系统的文件。
2. 将压缩包解压到一个纯英文路径的文件夹中。
3. 运行文件夹内的可执行程序即可！

### 💻 系统要求
- 64位操作系统

### 🐛 已知问题 / 注意事项
- **并发限制**：由于底层采用 SQLite 数据库，并发处理能力有限，此版本仅适合两到四人在本地使用。如需多人在线访问，强烈建议部署 `main` 分支下基于 MySQL 的高性能服务端版本。
- **可用性保障**：由于本人的设备支持有限，标注 `untested` 的版本**未经过测试**，本人仅使用工具对程序进行了打包。
- **安全警告**：此打包版本内置了默认的 Token 密钥及密码。出于安全考虑，在未参考文档 [修改 .env 配置](https://github.com/lainso/Couple-Wish/blob/db9825ca4f9ef4b0c0e82b99ad383dffd34c78de/README.CN.md#%E9%9D%9E%E5%AE%B9%E5%99%A8%E5%8C%96%E9%83%A8%E7%BD%B2) 之前，**切勿将本程序直接暴露在公网环境中**。

### 🌐 作者主页

- 个人网站：[https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)