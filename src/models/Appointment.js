const mongoose = require('mongoose');

const appointmentSchema = new mongoose.Schema({
  patientPhone: { 
    type: String, 
    required: true,
    trim: true
  },
  doctorId: { 
    type: mongoose.Schema.Types.ObjectId, 
    ref: 'Doctor',
    default: null
  },
  date: { 
    type: Date, 
    required: true,
    default: Date.now
  },
  time: { 
    type: String, 
    required: true 
  },
  status: { 
    type: String, 
    enum: ['pending', 'confirmed', 'cancelled', 'completed'],
    default: 'confirmed'
  },
  patientName: {
    type: String,
    default: 'Patient'
  },
  reason: {
    type: String,
    default: 'General consultation'
  },
  notes: {
    type: String,
    default: ''
  },
  cancellationReason: {
    type: String,
    default: ''
  },
  cancelledAt: {
    type: Date,
    default: null
  }
}, { 
  timestamps: true 
});

// Create index for faster queries
appointmentSchema.index({ patientPhone: 1, date: 1 });
appointmentSchema.index({ status: 1 });
appointmentSchema.index({ createdAt: -1 });

module.exports = mongoose.model('Appointment', appointmentSchema);