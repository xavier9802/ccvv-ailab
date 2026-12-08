# App Factory Gateway 1.0 · 跨设备智能体开发（开发候选）

目标：普通开发者在 Mac、Windows 或云端智能体中导入 Skill，使用 AILAB 浏览器账号授权，获取已授权应用的公开运行时/签名配置，发起云端构建并下载验签的 NPKG3。不在个人电脑保存 GitHub token 或发行私钥。当前仅覆盖发行服务；业务源码开发与 push 仍需要已有源码仓访问方式，未实现免 GitHub 源码写权限、自动开户或源码上传。平台更新需要另行完成正式发行，0.6.0 生产版本没有本接口。

## 管理员一次性配置
先完成原独立私有签名控制仓的真实验收；源代码读取凭证留在其 Secret 中，应用发行者私钥也只留在那里。网关另使用只绑定控制仓 Actions write / Contents read 的细粒度 PAT（推荐复用原计划的智能体专用凭证，但改为只保存在服务器），或单独 GitHub App installation，绝不复用平台 OTA App/密钥。不授予控制仓 Contents write/Administration，也不让业务应用读取此凭证。V0.7.0 镜像更新兼容模式使用独立细粒度 PAT，保存在已有 Core 只读挂载下的 runtime/release-app/app-factory/controller.token（容器内 /run/release-app/app-factory/controller.token），独立子目录，不使用 OTA 凭证。PAT 权限由管理员在 GitHub 核查；程序不能证明其全部权限。目录 0700、UID 1000 可读，秘密文件 0600。禁止提交或打印文件内容。显式环境变量模式仅供独立测试/定制部署。

创建 runtime/release-app/app-factory/profile.json（公开策略、非秘密），精确格式：
```json
{"format":1,"controlRepo":"OWNER/PRIVATE-CONTROL","controlRepoId":123,"controlCommit":"实际40位已审查main提交","apps":[{"appId":"com.ccvv.factoryacceptance","slug":"factoryacceptance","keyId":"factory-acceptance-1","repository":"OWNER/SOURCE","repositoryId":456}],"trust":{"runtimes":{},"keys":[]}}
```
所有值取真实 bootstrap 配置及审批后的 auto-sign / installer-trust 策略；空示例不可用。trust 仅含公钥、准确 scope 和已批准运行时引用。不要把生产密钥放进 profile。每个应用必须已经由签名控制仓批准。控制仓升级时更新经审核的 commit pin；旧任务不得误绑定新控制版本。
先通过现有平台发布/部署流程更新 Core。默认关闭；在配置与凭证审核完毕后由管理员在上述独立子目录创建 enabled 文件，内容 true，开启网关；移除 enabled 文件即可关闭。旧版 Compose 无需替换或修改。开发者中心中可按平台账号分配应用并撤销账号授权/设备。即使管理员也须明确分配应用。
 
## 智能体
使用受信任 DevKit 的 Node 22 与 Python 3（ZIP 提取），在专用目录保存权限 0600 的短期设备会话。用户仅在 AILAB HTTPS 页面输入账号密码及客户端显示的配对码，不把密码发给智能体。客户端不会自动启动浏览器；智能体应呈现授权链接，用户打开。配对有效 10 分钟、一次性 verifier，最多 5 次错误配对；设备会话最长 8 小时且随平台登录期限、密码修订、撤销失效。若过期，重新浏览器授权到新的会话文件（不要覆写现有会话文件）；跨设备不迁移秘密。

```bash
node scripts/app-factory-cloud.mjs login https://YOUR-AILAB /secure/session.json
node scripts/app-factory-cloud.mjs profile /secure/session.json
node scripts/app-factory-cloud.mjs jobs /secure/session.json
node scripts/app-factory-cloud.mjs release /secure/session.json APP_ID SOURCE_COMMIT VERSION NEW_OUTPUT
node scripts/app-factory-cloud.mjs resume /secure/session.json OUTPUT
node scripts/app-factory-cloud.mjs logout /secure/session.json
```

release 先保存 request.json 再调用服务器，网关对请求 ID 去重，派发不明不自动重试。resume 查询原任务；会话过期后同账号重新授权即可恢复原输出目录。任务记录最长 30 天，Actions artifact 有独立保留期限；超过期限需管理员核查私有 release，未实现自动历史制品恢复。若派发不明且无可见 run，管理员必须核查控制仓记录，禁止盲目重发。网关只允许固定控制仓 workflow、固定应用源码仓、账号自己的任务；签名控制端重新验证 main commit、授权和版本。下载返回短时私有 artifact URL，不含 GitHub 凭证；客户端检查 ZIP SHA-256/大小、仅提取三个允许文件，并复核 NPKG3 签名、请求和提交、完整解包。短期下载 URL 在过期前具有 bearer 能力，勿分享或记录。

## 验收边界
目前网关代码和测试为开发候选，不代表真实 GitHub 控制仓已接通，也不自动部署应用。服务器只调度/授权，不执行 Next 编译或传输整个制品。实际控制仓凭证、GitHub 免费额度、真实私有 artifact 下载、平台升级及两版本应用安装仍需验收。账号及应用授权只控制发行，不代替业务代码审查。所有应用仍为可信一方代码；签名流水线不允许任意外部源码。跨设备免配发行 Token 不等于跨设备免登录源码仓。
