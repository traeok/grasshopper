/**
 * Synthetic 33-line history corpus exercising every ordered drop category,
 * secret rule, and leak canary. Tokens are assembled dynamically so static
 * repository secret scanners do not flag test fixtures.
 */
export function leakCorpusLines(): string[] {
  return [
    // 1. github-token (canary: ghp_Zx9Qw8)
    `export GITHUB_TOKEN=${"ghp_" + "Zx9Qw8Er7Ty6Ui5Op4As3Df2Gh1Jk0LzXcVb"}`,
    // 2. openai-key (canary: sk-proj-T9xK2)
    `export OPENAI_API_KEY=${"sk-" + "proj-T9xK2mN4pQ6rS8tU0vW2xY4zA6bC8dE0f"}`,
    // 3. npm-token (canary: npm_Qw3Er5)
    `export NPM_TOKEN=${"npm_" + "Qw3Er5Ty7Ui9Op1As3Df5Gh7Jk9Lz1Xc3Vb5"}`,
    // 4. registry-config (canary: zq)
    "npm config set registry https://npm.zq.internal/",
    // 5. login-password (canary: Hunter2)
    "docker login -u dev -p Hunter2! reg.zq.internal",
    // 6. inline-db-password (canary: S3cr3t)
    "mysql -u root -pS3cr3tPass appdb",
    // 7. url-credentials (canaries: oauth2, CorrectHorse)
    "git clone https://oauth2:CorrectHorse@git.zq.internal/team/repo.git",
    // 8. gitlab-token (canary: glpat-)
    `export GITLAB_TOKEN=${"glpat-" + "AbCdEfGhIjKlMnOpQrStUv"}`,
    // 9. kept (canary: 10.20.30.40)
    "ssh deploy@10.20.30.40",
    // 10. kept (canary: zq)
    "cd /Users/alice/zq-project",
    // 11. aws-secret-key (canary: wJalrXUtnFEMI)
    `export AWS_SECRET_ACCESS_KEY=${"wJalrXUtnFEMI" + "/K7MDENG/bPxRfiCYEXAMPLEKEY"}`,
    // 12. aws-access-key (canary: AKIAIOSFODNN7EXAMPLE)
    `export AWS_ACCESS_KEY_ID=${"AKIA" + "IOSFODNN7EXAMPLE"}`,
    // 13. credential-command
    "gh auth login",
    // 14. credential-command
    "aws ssm get-parameter --name /prod/zq/db",
    // 15. jwt (canary: eyJhbGciOi)
    `curl -H "X-Token: ${"eyJhbGciOi" + "JIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"}" https://api.zq.internal/me`,
    // 16. curl-user (canaries: admin:, Pa55w0rd)
    "curl -u admin:Pa55w0rd https://api.zq.internal/status",
    // 17. registry-config
    "pip install --index-url https://pypi.zq.internal/simple zqpkg",
    // 18. kept
    "git status",
    // 19. kept
    "ssh ops@prod.zq.internal",
    // 20. kept
    "cat /var/log/zq-app.log",
    // 21. kept
    "curl https://internal.zq.example/health",
    // 22. leading-space (canary: sk_live_51Hx)
    ` export STRIPE_KEY=${"sk_live_" + "51HxAbCdEfGhIjKlMnOpQr"}`,
    // 23. sshpass-password (canary: Tr0ub4dor)
    "sshpass -p Tr0ub4dor3 ssh admin@10.20.30.40",
    // 24. netrc-line (canary: 0f8e7d6c5b4a)
    'echo "machine git.zq.internal login ci password 0f8e7d6c5b4a91" >> ~/.netrc',
    // 25. openssl-pass (canary: EncPassphrase)
    "openssl enc -aes-256-cbc -passin pass:EncPassphrase -in data.txt",
    // 26. possible-password (canary: 72f988bf)
    "Z72f988bf!",
    // 27. kept
    "git log --oneline -n 10",
    // 28. kept
    "npm test",
    // 29. kept
    "cd ~/work/zq-service",
    // 30. auth-header
    'curl -H "Authorization: Token my-local-key-99" https://api.zq.internal/v1',
    // 31. slack-webhook (canaries: hooks.slack.com, T00000000)
    `curl -X POST ${"https://hooks." + "slack.com/services/T00000000/B00000000/X1Y2Z3A4B5C6"}`,
    // 32. kept
    "ls -la",
    // 33. kept
    "pwd",
  ];
}

export function leakCorpusText(): string {
  return leakCorpusLines().join("\n") + "\n";
}
