const mongoose = require('mongoose');
const Doctor = require('./models/Doctor');
require('dotenv').config();

async function seedDatabase() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/doctor-appointments');
    
    console.log('🌱 Seeding database...');
    
    // Clear existing data
    await Doctor.deleteMany({});
    console.log('🗑️ Cleared existing doctors');
    
    // Add sample doctors
    const doctors = [
      {
        name: 'Dr. Sarah Smith',
        specialization: 'Cardiologist',
        availableHours: { start: '09:00', end: '17:00' }
      },
      {
        name: 'Dr. Michael Johnson',
        specialization: 'Dermatologist',
        availableHours: { start: '10:00', end: '18:00' }
      },
      {
        name: 'Dr. Emily Williams',
        specialization: 'Pediatrician',
        availableHours: { start: '08:00', end: '16:00' }
      }
    ];
    
    await Doctor.insertMany(doctors);
    console.log('✅ Added 3 doctors');
    
    console.log('🎉 Database seeded successfully!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Seeding error:', error);
    process.exit(1);
  }
}

seedDatabase();