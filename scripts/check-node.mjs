// Plain JavaScript on purpose: it has to run on old Node versions too, to explain the problem.
const [major] = process.versions.node.split('.').map(Number);
if (major < 24) {
  console.error(
    `\nThis tool needs Node.js 24 or later, and you are running ${process.versions.node}.\n` +
      'With nvm, run `nvm use` in this folder (it reads .nvmrc), or install Node 24 from https://nodejs.org.\n',
  );
  process.exit(1);
}
