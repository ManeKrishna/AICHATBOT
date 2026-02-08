const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const http = require('http');
const socketIo = require('socket.io');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});

// Middleware
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// Check for required environment variables
console.log('🔧 Environment Check:');
console.log('   PORT:', process.env.PORT || '5000 (default)');
console.log('   MONGODB_URI:', process.env.MONGODB_URI ? 'Set' : 'Not set');
console.log('   OPENAI_API_KEY:', process.env.OPENAI_API_KEY ? 'Set' : 'Not set');

if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === 'your_key_here') {
  console.warn('⚠️  WARNING: OPENAI_API_KEY is not properly configured in .env file');
  console.warn('⚠️  The bot will use enhanced fallback responses');
} else {
  console.log('✅ OpenAI API Key loaded successfully');
}

// MongoDB Connection
const mongoURI = process.env.MONGODB_URI || 'mongodb://localhost:27017/doctor-appointments';
mongoose.connect(mongoURI, {
  useNewUrlParser: true,
  useUnifiedTopology: true
})
.then(() => {
  console.log('✅ MongoDB connected');
  console.log('📊 Database:', mongoose.connection.db.databaseName);
})
.catch(err => {
  console.log('❌ MongoDB connection error:', err.message);
  console.log('⚠️  App will run but appointments won\'t be saved to database');
});

// Import models
const Doctor = require('./models/Doctor');
const Appointment = require('./models/Appointment');
const openaiService = require('./services/openai.service');

// Helper function to parse date strings like "Monday", "Tomorrow", etc.
function parseDate(dateStr) {
  if (!dateStr) return new Date();
  
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const today = new Date();
  const currentDay = today.getDay();
  
  // Check for day names
  const dayIndex = days.findIndex(day => dateStr.toLowerCase().includes(day));
  if (dayIndex !== -1) {
    let daysToAdd = dayIndex - currentDay;
    if (daysToAdd <= 0) daysToAdd += 7; // Next occurrence
    today.setDate(today.getDate() + daysToAdd);
    return today;
  }
  
  // Relative dates
  if (dateStr.toLowerCase().includes('today')) {
    return new Date();
  }
  
  if (dateStr.toLowerCase().includes('tomorrow')) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    return tomorrow;
  }
  
  if (dateStr.toLowerCase().includes('day after tomorrow')) {
    const date = new Date();
    date.setDate(date.getDate() + 2);
    return date;
  }
  
  // Try to parse as date string
  const parsed = new Date(dateStr);
  if (!isNaN(parsed)) return parsed;
  
  // Default to tomorrow
  const defaultDate = new Date();
  defaultDate.setDate(defaultDate.getDate() + 1);
  return defaultDate;
}

// Helper function to save appointment to database
async function saveAppointmentToDB(appointmentData) {
  try {
    console.log('💾 Saving appointment to database:', appointmentData);
    
    // Find doctor if specified
    let doctorId = null;
    if (appointmentData.doctor && !appointmentData.doctor.includes('Any available')) {
      const doctor = await Doctor.findOne({ 
        name: { $regex: appointmentData.doctor.split('(')[0].trim(), $options: 'i' } 
      });
      if (doctor) doctorId = doctor._id;
    }
    
    // Parse date
    const appointmentDate = parseDate(appointmentData.date);
    
    // Create appointment object
    const appointment = new Appointment({
      patientPhone: appointmentData.phone || 'unknown',
      doctorId: doctorId,
      date: appointmentDate,
      time: appointmentData.time,
      patientName: appointmentData.name || 'Patient',
      reason: appointmentData.reason || 'General consultation',
      status: 'confirmed',
      notes: `Booked via AI chat. Appointment ID: ${appointmentData.appointmentId || 'N/A'}`
    });
    
    // Save to database
    const savedAppointment = await appointment.save();
    console.log('✅ Appointment saved to DB with ID:', savedAppointment._id);
    
    // Populate doctor info
    if (doctorId) {
      await savedAppointment.populate('doctorId');
    }
    
    return {
      success: true,
      appointment: savedAppointment,
      message: 'Appointment saved successfully to database'
    };
    
  } catch (error) {
    console.error('❌ Error saving appointment to DB:', error.message);
    return {
      success: false,
      error: error.message,
      message: 'Failed to save appointment to database'
    };
  }
}

// API Routes
app.get('/', (req, res) => {
  res.json({ 
    message: 'AI Doctor Appointment Bot API',
    status: 'running',
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    features: ['Real-time chat', 'Appointment booking', 'AI-powered responses']
  });
});

// Get all appointments
app.get('/api/appointments', async (req, res) => {
  try {
    const appointments = await Appointment.find({})
      .populate('doctorId')
      .sort({ createdAt: -1 });
    res.json({
      success: true,
      count: appointments.length,
      appointments: appointments
    });
  } catch (error) {
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Get appointments by phone
app.get('/api/appointments/phone/:phone', async (req, res) => {
  try {
    const appointments = await Appointment.find({ 
      patientPhone: req.params.phone 
    })
    .populate('doctorId')
    .sort({ date: -1 });
    
    res.json({
      success: true,
      count: appointments.length,
      appointments: appointments
    });
  } catch (error) {
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Create new appointment via API
app.post('/api/appointments', async (req, res) => {
  try {
    const { patientPhone, doctorId, date, time, patientName, reason } = req.body;
    
    // Validate required fields
    if (!patientPhone || !time) {
      return res.status(400).json({ 
        success: false,
        error: 'Phone number and time are required' 
      });
    }
    
    const appointment = new Appointment({
      patientPhone,
      doctorId: doctorId || null,
      date: date ? new Date(date) : new Date(),
      time,
      patientName: patientName || 'Patient',
      reason: reason || 'General checkup',
      status: 'confirmed'
    });
    
    await appointment.save();
    
    // Populate doctor info if available
    if (doctorId) {
      await appointment.populate('doctorId');
    }
    
    res.json({ 
      success: true, 
      message: 'Appointment booked successfully!',
      appointment: appointment
    });
    
  } catch (error) {
    console.error('API Appointment error:', error);
    res.status(500).json({ 
      success: false,
      error: error.message
    });
  }
});

// Cancel appointment
app.post('/api/appointments/:id/cancel', async (req, res) => {
  try {
    const appointment = await Appointment.findByIdAndUpdate(
      req.params.id,
      { status: 'cancelled', cancelledAt: new Date() },
      { new: true }
    ).populate('doctorId');
    
    if (!appointment) {
      return res.status(404).json({ 
        success: false,
        error: 'Appointment not found' 
      });
    }
    
    res.json({ 
      success: true, 
      message: 'Appointment cancelled successfully',
      appointment 
    });
  } catch (error) {
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Seed initial data
app.post('/api/seed', async (req, res) => {
  try {
    // Clear existing data
    await Doctor.deleteMany({});
    await Appointment.deleteMany({});
    
    // Create doctors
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
    
    const createdDoctors = await Doctor.insertMany(doctors);
    
    // Create sample appointments
    const appointments = [
      {
        patientPhone: '9876543210',
        doctorId: createdDoctors[0]._id,
        date: new Date(Date.now() + 86400000), // Tomorrow
        time: '14:00',
        patientName: 'John Doe',
        reason: 'Heart checkup',
        status: 'confirmed'
      },
      {
        patientPhone: '9876543210',
        doctorId: createdDoctors[1]._id,
        date: new Date(Date.now() + 172800000), // Day after tomorrow
        time: '11:30',
        patientName: 'John Doe',
        reason: 'Skin rash',
        status: 'confirmed'
      }
    ];
    
    await Appointment.insertMany(appointments);
    
    res.json({ 
      success: true, 
      message: 'Database seeded successfully',
      doctors: createdDoctors.length,
      appointments: appointments.length
    });
    
  } catch (error) {
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
  try {
    const dbStatus = mongoose.connection.readyState;
    let appointmentCount = 0;
    let doctorCount = 0;
    
    if (dbStatus === 1) {
      appointmentCount = await Appointment.countDocuments({});
      doctorCount = await Doctor.countDocuments({});
    }
    
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      database: dbStatus === 1 ? 'connected' : 'disconnected',
      openai: process.env.OPENAI_API_KEY ? 'configured' : 'not configured',
      counts: {
        appointments: appointmentCount,
        doctors: doctorCount
      },
      memory: {
        rss: `${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB`,
        heap: `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)} MB`
      }
    });
  } catch (error) {
    res.status(500).json({ 
      success: false,
      error: error.message 
    });
  }
});

// Socket.io Real-time Chat with AI
io.on('connection', (socket) => {
  console.log('🔗 New client connected:', socket.id.substring(0, 8));
  
  // Initialize session
  const sessionId = socket.id;
  
  // Send welcome message
  setTimeout(() => {
    socket.emit('bot-message', {
      text: "Hello! I'm Dr. Appoint, your AI appointment assistant. 🤖\n\nI can help you:\n• 📅 Book appointments\n• ❌ Cancel appointments\n• 👨‍⚕️ Check doctor availability\n• 🔄 Reschedule appointments\n\nHow can I help you today?",
      type: 'welcome',
      sessionId: sessionId
    });
  }, 500);
  
  // Handle user messages
  socket.on('user-message', async (data) => {
    const { message, phone } = data || {};
    console.log(`📩 [${sessionId.substring(0, 8)}] User:`, message);
    
    if (!message || message.trim() === '') {
      socket.emit('bot-message', {
        text: "Please type a message to continue our conversation.",
        type: 'error'
      });
      return;
    }
    
    // Show typing indicator
    socket.emit('typing', true);
    
    try {
      // Get AI response
      const aiResponse = await openaiService.getChatResponse(message, sessionId);
      // In the user-message event handler, after getting AI response:

// Check if there's cancellation data
const cancellationData = openaiService.getCancellationData();
if (cancellationData && cancellationData.requiresAction) {
  // Emit an event to frontend to handle cancellation
  socket.emit('cancellation-request', {
    appointmentId: cancellationData.appointmentId,
    reason: cancellationData.reason,
    requiresConfirmation: true
  });
}
      
      // Send AI response
      socket.emit('bot-message', {
        text: aiResponse,
        type: 'response',
        sessionId: sessionId
      });
      
      // IMPORTANT: Check if appointment data is ready to save
      // This should be called AFTER the AI response is generated
      const appointmentData = openaiService.getAppointmentData();
      
      if (appointmentData) {
        console.log('📦 Appointment ready to save:', appointmentData);
        
        // Add phone from socket if not in appointment data
        if (!appointmentData.phone && phone) {
          appointmentData.phone = phone;
        }
        
        // Save to database
        if (mongoose.connection.readyState === 1) {
          const saveResult = await saveAppointmentToDB(appointmentData);
          
          if (saveResult.success) {
            console.log('✅ Appointment saved with ID:', saveResult.appointment._id);
            
            // Notify frontend
            socket.emit('appointment-saved', {
              success: true,
              appointmentId: saveResult.appointment._id,
              appointmentNumber: appointmentData.appointmentId,
              message: '✅ Appointment saved to database successfully!'
            });
          } else {
            console.error('Failed to save appointment:', saveResult.error);
            socket.emit('appointment-saved', {
              success: false,
              message: '❌ Appointment recorded but not saved to database'
            });
          }
        } else {
          console.warn('⚠️ MongoDB not connected, appointment not saved to DB');
          socket.emit('appointment-saved', {
            success: false,
            message: '⚠️ Database not connected. Appointment not saved.'
          });
        }
      }
      
      // Also check if this is a confirmation question
      if (aiResponse.includes('Is this correct?') || aiResponse.includes('confirm?')) {
        console.log('🔍 AI is asking for confirmation');
        
        // Get current appointment details from conversation state
        const state = openaiService.conversationStates?.get(sessionId);
        if (state && state.appointment) {
          socket.emit('appointment-ready', {
            details: state.appointment,
            requiresConfirmation: true
          });
        }
      }
      
    } catch (error) {
      console.error('Error processing message:', error);
      socket.emit('bot-message', {
        text: "Sorry, I encountered an error. Please try again.",
        type: 'error'
      });
    } finally {
      // Hide typing indicator
      socket.emit('typing', false);
    }
  });
  
  // Handle direct appointment booking from frontend
  socket.on('book-appointment', async (appointmentData) => {
    console.log('📝 Direct booking request:', appointmentData);
    
    try {
      // Validate data
      if (!appointmentData.patientPhone || !appointmentData.time) {
        socket.emit('booking-error', {
          message: 'Phone number and time are required'
        });
        return;
      }
      
      // Save to database
      const saveResult = await saveAppointmentToDB(appointmentData);
      
      if (saveResult.success) {
        socket.emit('appointment-booked', {
          success: true,
          appointment: saveResult.appointment,
          message: '✅ Appointment booked and saved to database successfully!'
        });
      } else {
        socket.emit('booking-error', {
          message: saveResult.error || 'Failed to save appointment'
        });
      }
      
    } catch (error) {
      console.error('Booking error:', error);
      socket.emit('booking-error', {
        message: 'Failed to book appointment: ' + error.message
      });
    }
  });
  
  // Handle appointment cancellation
  socket.on('cancel-appointment', async (data) => {
    try {
      const { appointmentId, reason } = data || {};
      
      if (!appointmentId) {
        socket.emit('cancellation-error', {
          message: 'Appointment ID is required'
        });
        return;
      }
      
      const appointment = await Appointment.findByIdAndUpdate(
        appointmentId,
        { 
          status: 'cancelled', 
          cancelledAt: new Date(),
          cancellationReason: reason || 'Patient requested'
        },
        { new: true }
      ).populate('doctorId');
      
      if (!appointment) {
        socket.emit('cancellation-error', {
          message: 'Appointment not found'
        });
        return;
      }
      
      socket.emit('appointment-cancelled', {
        success: true,
        appointment: appointment,
        message: '❌ Appointment cancelled successfully'
      });
      
    } catch (error) {
      console.error('Cancellation error:', error);
      socket.emit('cancellation-error', {
        message: 'Failed to cancel appointment: ' + error.message
      });
    }
  });
  
  // Get user's appointments
  socket.on('get-appointments', async (phone) => {
    try {
      if (!phone) {
        socket.emit('appointments-data', {
          success: false,
          message: 'Phone number is required'
        });
        return;
      }
      
      const appointments = await Appointment.find({ 
        patientPhone: phone,
        status: { $ne: 'cancelled' }
      })
      .populate('doctorId')
      .sort({ date: 1 });
      
      socket.emit('appointments-data', {
        success: true,
        appointments: appointments,
        count: appointments.length
      });
      
    } catch (error) {
      console.error('Get appointments error:', error);
      socket.emit('appointments-data', {
        success: false,
        message: 'Failed to fetch appointments'
      });
    }
  });
  
  // Handle phone number submission
  socket.on('set-phone', (phone) => {
    console.log(`📱 Phone set for ${sessionId.substring(0, 8)}:`, phone);
    socket.emit('phone-saved', {
      success: true,
      phone: phone,
      message: '📱 Phone number saved successfully!'
    });
  });
  
  // Handle disconnection
  socket.on('disconnect', () => {
    console.log('🔌 Client disconnected:', socket.id.substring(0, 8));
    // Clear conversation state
    if (openaiService.clearConversation) {
      openaiService.clearConversation(sessionId);
    }
  });
});

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('Server error:', err.stack);
  res.status(500).json({
    success: false,
    error: 'Something went wrong!',
    message: err.message
  });
});

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: 'Endpoint not found',
    availableEndpoints: [
      'GET /',
      'GET /api/appointments',
      'GET /api/appointments/phone/:phone',
      'POST /api/appointments',
      'POST /api/seed',
      'GET /api/health'
    ]
  });
});

// Start server
const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  console.log(`\n🚀 Server running on http://localhost:${PORT}`);
  console.log(`📁 MongoDB: ${mongoose.connection.readyState === 1 ? 'Connected ✅' : 'Not connected ⚠️'}`);
  console.log(`🤖 OpenAI: ${process.env.OPENAI_API_KEY ? 'Configured ✅' : 'Using fallback ⚠️'}`);
  console.log(`\n📋 Available endpoints:`);
  console.log(`   http://localhost:${PORT}/ - Frontend UI`);
  console.log(`   http://localhost:${PORT}/api/health - Health check`);
  console.log(`   http://localhost:${PORT}/api/appointments - All appointments`);
  console.log(`   http://localhost:${PORT}/api/seed - Initialize database (POST)`);
  console.log(`\n💡 Debugging:`);
  console.log(`   1. Check database: curl http://localhost:${PORT}/api/health`);
  console.log(`   2. View appointments: curl http://localhost:${PORT}/api/appointments`);
  console.log(`   3. Test appointment: curl -X POST http://localhost:${PORT}/api/appointments -H "Content-Type: application/json" -d '{"patientPhone":"1234567890","time":"14:00"}'`);
});