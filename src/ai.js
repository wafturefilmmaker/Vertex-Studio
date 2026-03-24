const { Ollama } = require('ollama');

const ollama = new Ollama();

/**
 * Kullanıcıdan gelen mesajı Ollama'ya gönderir ve cevabı döndürür.
 * @param {string} message - Kullanıcının mesajı
 * @param {string} model - Kullanılacak model (varsayılan: llama3)
 * @returns {Promise<string>} AI yanıtı
 */
async function chat(message, model = 'llama3') {
    try {
        console.log(`Sending message to Ollama (${model}):`, message);
        
        const response = await ollama.chat({
            model: model,
            messages: [{ role: 'user', content: message }],
        });

        return response.message.content;
    } catch (error) {
        console.error('Ollama Error:', error);
        
        // Model not found (404)
        if (error.status_code === 404 || (error.message && error.message.includes('not found'))) {
            return `⚠️ ERROR: Model '${model}' not found.\n\nSolution: Run "ollama pull ${model}" in your terminal to download it. Once downloaded, try again.`;
        }
        
        // Service down
        if (error.message && (error.message.includes('ECONNREFUSED') || error.message.includes('fetch'))) {
            return "❌ ERROR: Could not connect to the Ollama service. Please ensure the Ollama app is running.";
        }
        
        return `❌ An unexpected error occurred: ${error.message}`;
    }
}

module.exports = { chat };
