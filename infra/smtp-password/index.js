// Custom resource of infra/stack.ts: derives the SMTP password of SES from the secret key of the sending login and
// stores username and password in a secret. The algorithm: docs.aws.amazon.com/ses/latest/dg/smtp-credentials.html.
// Plain CommonJS, so Lambda runs this file as it is and the tests load the same file.
"use strict";
const { createHmac } = require("node:crypto");

/** Fixed values of the algorithm. */
const DATE = "11111111";
const SERVICE = "ses";
const TERMINAL = "aws4_request";
const MESSAGE = "SendRawEmail";
const VERSION = 0x04;

function smtpPassword(secretAccessKey, region) {
  const sign = (key, text) => createHmac("sha256", key).update(text, "utf8").digest();
  let signature = sign(`AWS4${secretAccessKey}`, DATE);
  for (const part of [region, SERVICE, TERMINAL, MESSAGE]) signature = sign(signature, part);
  return Buffer.concat([Buffer.from([VERSION]), signature]).toString("base64");
}

/** On delete nothing is left to do: the secrets go with the stack. */
async function handler(event) {
  const { KeySecretArn, SmtpSecretArn, Username, Region } = event.ResourceProperties;
  if (event.RequestType !== "Delete") {
    // The SDK is part of the Lambda runtime; it is loaded here, so the tests need no AWS package.
    const { SecretsManagerClient, GetSecretValueCommand, PutSecretValueCommand } = require("@aws-sdk/client-secrets-manager");
    const client = new SecretsManagerClient({});
    const key = (await client.send(new GetSecretValueCommand({ SecretId: KeySecretArn }))).SecretString;
    const password = smtpPassword(key, Region);
    await client.send(new PutSecretValueCommand({ SecretId: SmtpSecretArn, SecretString: JSON.stringify({ username: Username, password }) }));
  }
  return { PhysicalResourceId: Username };
}

module.exports = { handler, smtpPassword };
