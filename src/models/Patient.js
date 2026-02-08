const mongoose = require('mongoose');

const patientSchema = new mongoose.Schema({
  phone: { type: String, required: true },
  name: { type: String, required: true }
}, { timestamps: true });

module.exports = mongoose.model('Patient', patientSchema);