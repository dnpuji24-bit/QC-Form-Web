const express = require('express');
const path = require('path');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const publicDir = path.join(__dirname, 'public');

app.use((req, res, next) => {
  if (req.path === '/sw.js' || req.path === '/public/sw.js') {
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
});

app.use('/public', express.static(publicDir));
app.use(express.static(publicDir));

app.use((req, res) => {
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`QC Form dev server running at http://${HOST}:${PORT}`);
});
