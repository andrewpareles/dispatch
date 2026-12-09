import { App } from "aws-cdk-lib";
import { BotsStack } from "./stack";

// No account or region in the stack: it deploys to the AWS CLI's (its profile's), and synthesizes without credentials.
const app = new App();
new BotsStack(app, "DispatchBots", { description: "Dispatch's review bots: the void-dispatch GitHub App's webhook, and the worker that reviews pull requests with Claude on Bedrock." });
