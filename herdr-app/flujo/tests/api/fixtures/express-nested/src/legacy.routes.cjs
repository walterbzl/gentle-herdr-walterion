const express = require("express");
const router = express.Router();

router.get("/viejo", (req, res) => res.send("viejo"));

module.exports = router;
