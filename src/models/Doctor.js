const mongoose = require('mongoose');

const doctorSchema = new mongoose.Schema({
  name: { type: String, required: true },
  specialization: String,
  availableHours: {
    start: { type: String, default: "09:00" },
    end: { type: String, default: "17:00" }
  }
}, { timestamps: true });

module.exports = mongoose.model('Doctor', doctorSchema);