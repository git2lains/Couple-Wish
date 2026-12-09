[中文版本](README.CN.md)

### 🌟 Version Notes

This is the **local desktop client version** of Couple-Wish.

Unlike the main version, this version uses an SQLite database, **requiring no database environment configuration or installation**. It's ready to use out of the box, and all data is stored locally, making it suitable for small-scale trials.

### 🚀 How to Use

1. Download the file for your operating system from the `Assets` section on the [latest release page](https://github.com/lainso/Couple-Wish/releases/latest).

2. Extract the compressed file to a folder with a path containing only English characters.

3. Simply run the executable program within the folder!

### 💻 System Requirements

- 64-bit Operating System

### 🐛 Known Issues / Precautions

- **Concurrency Limitations**: Due to the use of an SQLite database, concurrency processing capabilities are limited. This version is only suitable for two to four local users. For multi-user online access, it is strongly recommended to deploy a high-performance MySQL-based server version under the `main` branch. 
- **Availability Guarantee:** Due to limited device support on my end, versions marked `untested` **have not been tested**; I have merely used tools to package the program.
- **Security Warning:** This packaged version includes a default token key and password. For security reasons, **do not expose this program directly to the public internet** until you have referred to the documentation [Modify .env configuration](https://github.com/lainso/Couple-Wish#local-development-without-docker).

### 🌐 Author's Website

- Personal Site: [https://git2lains.github.io/personal-site](https://git2lains.github.io/personal-site)