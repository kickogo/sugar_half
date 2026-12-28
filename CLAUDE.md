# Tosweet 微信小程序

## 项目入口

目录、工具和旧版资料见[项目导航](docs/README.md)。

在微信开发者工具中导入根目录 project.config.json。页面和底栏以 miniprogram/app.json 为准。首页、点单、积分、购物车和我的为五个常驻入口。运营工作台及其子页面需要管理员权限。

- miniprogram/app.js 初始化微信云开发。环境和实际函数名以客户端配置为准。
- miniprogram/pages/ 保存页面及交互状态。服务调用放在 services/，规格和金额展示等纯逻辑放在 utils/。
- cloudfunctions/ 保存各自独立打包的云函数源码。部署前必须核实环境、存储模型及线上接口，不可直接覆盖同名或带前缀的函数。
- config/ 存放数据合同、样例和部署说明。生产密钥不得进入仓库、日志或截图。
- 先查看 AGENTS.md 和 .trellis/spec/ 中对应的前后端规范。

## 开发与验证

使用 Node.js 22。npm test 执行根目录测试，npm run test:all 同时执行云函数内的测试，npm run check:cloudfunctions 检查云函数 SDK 声明。提交前运行 git diff --check。

使用 rpx 和 app.wxss 中的颜色、圆角及安全区样式。图片声明 mode，商品列表延迟加载。可编辑价格与数量仅供展示，金额、库存、身份、角色和订单状态由服务端核实。支付、退款与重试要保留幂等性。

在微信开发者工具和真机上检查商品选择、购物车同步、结算、弱网恢复和管理员权限。测试通过不能替代目标环境的联调。
