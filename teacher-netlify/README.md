# 教师班心情问卷云端接口

这是独立部署到 Netlify 的教师问卷站点和云端接口，`/teacher/` 同时提供教师填写页与管理看板，`/api/*` 由 Netlify Function 处理。

## 部署设置

- 设置 `CLASS_CODE` 和 `ADMIN_CODE` 两个 Netlify 环境变量，值至少 32 个字符。
- 可设置 `SURVEY_PAGE_URL` 指定二维码打开的教师问卷地址；未设置时使用当前 Netlify 站点的 `/teacher/`。
- Netlify Functions 使用 `@netlify/blobs` 保存问卷阶段设置和每位老师各阶段的选择。

现有 20 位教师名单已包含在函数中，王岩只保留一位。仓库不包含任何口令或提交记录。
