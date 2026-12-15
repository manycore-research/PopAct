// Use reserved domains in tests even when the developer has configured live sites.
Object.assign(require('../../dist/node/shared/deployment-hosts.json'), {
  responsesGateway: 'gateway.example.invalid'
});
