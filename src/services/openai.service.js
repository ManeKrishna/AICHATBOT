const { OpenAI } = require('openai');
require('dotenv').config();

class OpenAIService {
  constructor() {
    // Check if API key exists
    if (!process.env.OPENAI_API_KEY || process.env.OPENAI_API_KEY === 'your_key_here') {
      console.error('❌ OPENAI_API_KEY is not properly configured in .env file');
      console.error('⚠️  Using enhanced fallback responses');
      this.openai = null;
      this.useFallback = true;
    } else {
      console.log('✅ OpenAI API Key loaded successfully');
      this.openai = new OpenAI({
        apiKey: process.env.OPENAI_API_KEY
      });
      this.useFallback = false;
    }
    
    // Store conversation states
    this.conversationStates = new Map();
    
    // Enhanced system prompt
    this.systemPrompt = `You are Dr. Appoint, an AI assistant for medical appointment booking.

CANCELLATION HANDLING:
1. When user wants to cancel an appointment:
   - Ask for appointment ID or phone number
   - OR show their appointments if they don't know the ID
   - Confirm cancellation before proceeding

2. APPOINTMENT BOOKING FLOW:
   - Collect: Date, Time, Doctor, Phone
   - Show summary and ask for confirmation
   - Book if confirmed, modify if not

3. DOCTOR SPECIALIZATIONS:
   - Dermatologist: Dr. Michael Johnson
   - Cardiologist: Dr. Sarah Smith
   - Pediatrician: Dr. Emily Williams

Always be helpful and provide clear options.`;

    this.appointmentKeywords = ['appointment', 'book', 'schedule', 'cancel', 'doctor'];
  }

  async getChatResponse(userMessage, sessionId) {
    // Get or create conversation state
    if (!this.conversationStates.has(sessionId)) {
      this.conversationStates.set(sessionId, {
        mode: 'general',
        appointment: null,
        awaitingConfirmation: false,
        awaitingChange: false,
        awaitingCancellation: false,
        history: []
      });
    }
    
    const state = this.conversationStates.get(sessionId);
    state.history.push({ role: 'user', content: userMessage });
    
    // Keep conversation history manageable
    if (state.history.length > 8) {
      state.history = state.history.slice(-8);
    }
    
    const text = userMessage.toLowerCase().trim();
    
    // Check for cancellation requests FIRST
    if (text.includes('cancel') && text.includes('appointment')) {
      return this.handleCancellationRequest(text, state, sessionId);
    }
    
    // If awaiting confirmation
    if (state.awaitingConfirmation) {
      return this.handleConfirmationResponse(text, state, sessionId);
    }
    
    // If awaiting change details
    if (state.awaitingChange) {
      return this.handleChangeRequest(text, state);
    }
    
    // If awaiting cancellation confirmation
    if (state.awaitingCancellation) {
      return this.handleCancellationConfirmation(text, state);
    }
    
    // Use OpenAI if available
    if (!this.useFallback && this.openai) {
      try {
        return await this.getOpenAIResponse(userMessage, state, sessionId);
      } catch (error) {
        console.error('OpenAI error:', error.message);
        this.useFallback = true;
      }
    }
    
    // Fallback
    return this.getFallbackResponse(userMessage, state);
  }

  // Handle cancellation requests
  handleCancellationRequest(text, state, sessionId) {
    // Check if appointment ID is provided
    const aptIdMatch = text.match(/APT-\d+/i);
    
    if (aptIdMatch) {
      state.awaitingCancellation = true;
      state.cancellationId = aptIdMatch[0];
      return `I found appointment ID: ${aptIdMatch[0]}\n\nAre you sure you want to cancel this appointment? (yes/no)`;
    }
    
    // If no ID, ask for it
    state.mode = 'cancellation';
    return `To cancel an appointment, I need either:\n1. Your appointment ID (e.g., APT-12345678)\n2. OR your phone number to look up appointments\n\nWhich would you like to provide?`;
  }

  // Handle cancellation confirmation
  handleCancellationConfirmation(text, state) {
    const positive = ['yes', 'y', 'yeah', 'yep', 'confirm', 'sure'];
    const negative = ['no', 'n', 'nope', 'nah', 'cancel'];
    
    const isPositive = positive.some(keyword => text.includes(keyword));
    
    if (isPositive) {
      state.awaitingCancellation = false;
      
      // IMPORTANT: Flag this as a cancellation for server to handle
      this.lastCancellationData = {
        appointmentId: state.cancellationId,
        reason: 'User requested cancellation',
        requiresAction: true // This tells server to handle cancellation
      };
      
      delete state.cancellationId;
      return `✅ Cancellation request submitted for appointment ${state.lastCancellationId || ''}.\n\nThe clinic will process your request and contact you if needed.`;
    } else {
      state.awaitingCancellation = false;
      delete state.cancellationId;
      return "Cancellation cancelled. How else can I help you?";
    }
  }

  // Handle confirmation responses
  handleConfirmationResponse(text, state, sessionId) {
    console.log('🔍 Handling confirmation response:', text);
    
    const positive = ['yes', 'y', 'yeah', 'yep', 'confirm', 'correct', 'ok', 'okay', 'sure', 'book it'];
    const negative = ['no', 'n', 'nope', 'nah', 'incorrect', 'wrong', 'change', 'modify'];
    
    const isPositive = positive.some(keyword => text.includes(keyword));
    const isNegative = negative.some(keyword => text.includes(keyword));
    
    if (isPositive) {
      // Book the appointment
      state.awaitingConfirmation = false;
      state.mode = 'general';
      
      // Generate appointment ID
      const aptId = `APT-${Date.now().toString().slice(-8)}`;
      
      // Ensure doctor has a value
      if (!state.appointment.doctor) {
        state.appointment.doctor = 'Any available doctor';
      }
      
      // Format success message
      const apt = state.appointment;
      const successMessage = `✅ Appointment booked successfully!\n\n📋 Appointment Details:\n• ID: ${aptId}\n• Date: ${apt.date}\n• Time: ${apt.time}\n• Doctor: ${apt.doctor}\n• Phone: ${apt.phone}\n\nYou'll receive a confirmation message shortly. Thank you!`;
      
      // IMPORTANT: Return appointment data for database saving
      this.lastAppointmentData = {
        ...apt,
        appointmentId: aptId,
        status: 'confirmed'
      };
      
      // Clear state
      state.appointment = null;
      
      return successMessage;
    }
    
    if (isNegative) {
      // User wants to change something
      state.awaitingConfirmation = false;
      state.awaitingChange = true;
      return "What would you like to change? Please specify:\n• Date\n• Time\n• Doctor\n• Phone\n\nOr say 'cancel' to start over.";
    }
    
    // If neither yes nor no, check if user provided new details
    const newDetails = this.extractAppointmentDetails(text);
    if (newDetails.date || newDetails.time || newDetails.doctor || newDetails.phone) {
      // Update appointment with new details
      state.appointment = { ...state.appointment, ...newDetails };
      state.awaitingConfirmation = true;
      return this.getConfirmationMessage(state.appointment);
    }
    
    // Not understood
    return "Please respond with 'yes' to confirm or 'no' to make changes. Is the appointment correct?";
  }

  // Handle change requests
  handleChangeRequest(text, state) {
    if (text.includes('cancel') || text.includes('start over')) {
      state.appointment = null;
      state.awaitingChange = false;
      return "Cancelled! Let's start over. How can I help you?";
    }
    
    // Extract what to change
    const changes = this.extractAppointmentDetails(text);
    
    if (Object.keys(changes).length === 0) {
      return "Please specify what you'd like to change: date, time, doctor, or phone?";
    }
    
    // Update appointment
    state.appointment = { ...state.appointment, ...changes };
    state.awaitingChange = false;
    state.awaitingConfirmation = true;
    
    return this.getConfirmationMessage(state.appointment);
  }

  // Get confirmation message
  getConfirmationMessage(appointment) {
    return `Let me confirm:\n📅 Date: ${appointment.date}\n⏰ Time: ${appointment.time}\n👨‍⚕️ Doctor: ${appointment.doctor || 'Any available'}\n📱 Phone: ${appointment.phone}\n\nIs this correct? (yes/no)`;
  }

  // Extract appointment details from message
  extractAppointmentDetails(text) {
    const details = {};
    
    // Extract date
    const dateMatch = this.extractDate(text);
    if (dateMatch) details.date = dateMatch;
    
    // Extract time
    const timeMatch = this.extractTime(text);
    if (timeMatch) details.time = timeMatch;
    
    // Extract doctor - IMPROVED
    const doctorMatch = this.extractDoctor(text);
    if (doctorMatch) details.doctor = doctorMatch;
    
    // Extract phone
    const phoneMatch = this.extractPhone(text);
    if (phoneMatch) details.phone = phoneMatch;
    
    return details;
  }

  // OpenAI response
  async getOpenAIResponse(userMessage, state, sessionId) {
    const messages = [
      { role: "system", content: this.systemPrompt },
      ...state.history.map(msg => ({ role: msg.role, content: msg.content })),
      { role: "user", content: userMessage }
    ];
    
    const completion = await this.openai.chat.completions.create({
      model: "gpt-3.5-turbo",
      messages: messages,
      temperature: 0.7,
      max_tokens: 200
    });
    
    const response = completion.choices[0].message.content;
    
    // Check if this is asking for confirmation
    if (response.includes('Is this correct?') || response.includes('confirm?')) {
      // Extract appointment details from conversation
      const details = this.extractAppointmentDetailsFromHistory(state.history, userMessage);
      if (details.date && details.time && details.phone) {
        state.appointment = details;
        state.awaitingConfirmation = true;
        state.mode = 'appointment';
      }
    }
    
    // Check if this is booking completion
    if (response.includes('booked successfully') || response.includes('Appointment booked')) {
      state.awaitingConfirmation = false;
      state.mode = 'general';
      
      // Generate appointment data for database
      if (state.appointment) {
        const aptId = `APT-${Date.now().toString().slice(-8)}`;
        this.lastAppointmentData = {
          ...state.appointment,
          appointmentId: aptId,
          status: 'confirmed'
        };
        state.appointment = null;
      }
    }
    
    state.history.push({ role: 'assistant', content: response });
    return response;
  }

  // Extract details from conversation history
  extractAppointmentDetailsFromHistory(history, currentMessage) {
    const recentMessages = [...history.slice(-3).map(h => h.content), currentMessage];
    const combinedText = recentMessages.join(' ').toLowerCase();
    
    return this.extractAppointmentDetails(combinedText);
  }

  // Fallback response - IMPROVED
  getFallbackResponse(userMessage, state) {
    const text = userMessage.toLowerCase();
    
    // Check for cancellation
    if (text.includes('cancel')) {
      return this.handleCancellationRequest(text, state);
    }
    
    // Check if this is an appointment request
    const details = this.extractAppointmentDetails(text);
    const hasDetails = details.date || details.time || details.doctor || details.phone;
    
    if (hasDetails || text.includes('appointment') || text.includes('book') || text.includes('schedule')) {
      // Update or create appointment
      if (!state.appointment) {
        state.appointment = details;
      } else {
        state.appointment = { ...state.appointment, ...details };
      }
      
      // Ensure doctor has a default
      if (!state.appointment.doctor) {
        state.appointment.doctor = 'Any available doctor';
      }
      
      // Check if we have enough info to confirm
      const apt = state.appointment;
      if (apt.date && apt.time && apt.phone) {
        state.awaitingConfirmation = true;
        return this.getConfirmationMessage(apt);
      } else {
        // Ask for missing info
        const missing = [];
        if (!apt.date) missing.push('date');
        if (!apt.time) missing.push('time');
        if (!apt.phone) missing.push('phone number');
        
        let response = "I need a few more details:\n";
        if (!apt.date) response += "• What date? (e.g., Monday, tomorrow)\n";
        if (!apt.time) response += "• What time? (e.g., 3 PM, morning)\n";
        if (!apt.phone) response += "• Your phone number\n";
        
        return response;
      }
    }
    
    // General response
    return "Hello! I'm Dr. Appoint. I can help you:\n• Book appointments\n• Cancel appointments\n• Check appointment status\n\nTo book: Provide date, time, doctor type, and phone\nTo cancel: Provide appointment ID or phone number";
  }

  // Helper methods for extraction - IMPROVED
  extractDate(text) {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    for (const day of days) {
      if (text.includes(day)) return day.charAt(0).toUpperCase() + day.slice(1);
    }
    
    if (text.includes('today')) return 'Today';
    if (text.includes('tomorrow')) return 'Tomorrow';
    if (text.includes('day after tomorrow')) return 'Day after tomorrow';
    
    // Date patterns
    const dateMatch = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
    if (dateMatch) {
      const month = dateMatch[1];
      const day = dateMatch[2];
      const year = dateMatch[3] || new Date().getFullYear();
      return `${month}/${day}/${year}`;
    }
    
    return null;
  }

  extractTime(text) {
    // Match patterns like 5pm, 5:30pm, 5 PM, 17:00
    const timePatterns = [
      /\b(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?\b/i,
      /\b(\d{1,2})\s*(am|pm|a\.m\.|p\.m\.)\b/i,
      /\b(\d{1,2})(?::(\d{2}))?\s*(pm|am)\b/i
    ];
    
    for (const pattern of timePatterns) {
      const match = text.match(pattern);
      if (match) {
        let hours = parseInt(match[1]);
        const minutes = match[2] || '00';
        const period = match[3] ? match[3].toLowerCase() : '';
        
        // Format time
        let formattedHours = hours;
        if (period.includes('pm') && hours < 12) formattedHours = hours + 12;
        if (period.includes('am') && hours === 12) formattedHours = 0;
        
        const timeStr = `${formattedHours.toString().padStart(2, '0')}:${minutes}`;
        const periodStr = period ? ` ${period.toUpperCase()}` : '';
        
        // Return in user-friendly format
        const displayHours = period ? `${hours}${period.toUpperCase()}` : timeStr;
        return `${displayHours}`;
      }
    }
    
    return null;
  }

  extractDoctor(text) {
    if (text.includes('dermatologist') || text.includes('skin') || text.includes('johnson')) {
      return 'Dr. Michael Johnson (Dermatologist)';
    }
    if (text.includes('cardiologist') || text.includes('heart') || text.includes('smith')) {
      return 'Dr. Sarah Smith (Cardiologist)';
    }
    if (text.includes('pediatrician') || text.includes('child') || text.includes('williams')) {
      return 'Dr. Emily Williams (Pediatrician)';
    }
    if (text.includes('doctor') && (text.includes('any') || !text.includes('specific'))) {
      return 'Any available doctor';
    }
    
    return null;
  }

  extractPhone(text) {
    // Match 10-digit numbers
    const phoneMatch = text.match(/\b\d{10}\b/);
    return phoneMatch ? phoneMatch[0] : null;
  }

  // Get appointment data for saving
  getAppointmentData() {
    const data = this.lastAppointmentData;
    this.lastAppointmentData = null;
    return data;
  }

  // Get cancellation data for processing
  getCancellationData() {
    const data = this.lastCancellationData;
    this.lastCancellationData = null;
    return data;
  }

  // Clear conversation
  clearConversation(sessionId) {
    this.conversationStates.delete(sessionId);
  }
}

module.exports = new OpenAIService();