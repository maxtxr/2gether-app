
import { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  StyleSheet,
} from 'react-native';
import { useHeaderHeight } from '@react-navigation/elements';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radii } from '../theme';
import { useApp } from '../context/AppContext';
import { Avatar } from '../components';
import { supabase } from '../../lib/supabase';

export default function ChatScreen({ route, navigation }) {
  const {
    events,
    chats,
    loadMessages,
    markConversationRead,
    findEventConversation,
    sendMessage,
    showFeedback,
  } = useApp();

  const { conversationId, eventId, otherName } = route.params;

  // A conversa pode ainda não existir quando o ecrã é aberto.
  const [activeConversationId, setActiveConversationId] = useState(
    conversationId || null
  );

  const event = events.find((e) => e.id === eventId);
  const messages = activeConversationId
    ? chats[activeConversationId] || []
    : [];

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();

  const listRef = useRef(null);
  const lookedUpConversation = useRef(false);

  // Keep the message input above the keyboard on both platforms.
  useEffect(() => {
    const showEvent =
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent =
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';

    const show = Keyboard.addListener(showEvent, () => {
      setKeyboardVisible(true);
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true })
      );
    });
    const hide = Keyboard.addListener(hideEvent, () =>
      setKeyboardVisible(false)
    );

    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  // Conversa privada entre um participante e o organizador
  useEffect(() => {
    navigation.setOptions({
      title: otherName ? `Chat with ${otherName}` : 'Chat',
    });
  }, [navigation, otherName]);

  // When the chat is opened from the event page we only know the event ID.
  // Resolve the existing conversation so the same history is shown as in the
  // Chats inbox (instead of an empty chat).
  useEffect(() => {
    if (activeConversationId || !eventId || lookedUpConversation.current) return;

    lookedUpConversation.current = true;

    let mounted = true;

    findEventConversation(eventId)
      .then((conversation) => {
        if (mounted && conversation?.id) {
          setActiveConversationId(conversation.id);
          navigation.setParams({ conversationId: conversation.id });
        }
      })
      .catch((error) => {
        console.error('Could not resolve event conversation:', error.message);
      });

    return () => {
      mounted = false;
    };
  }, [activeConversationId, eventId, findEventConversation, navigation]);

  useEffect(() => {
    if (!activeConversationId) return;

    const load = async () => {
      try {
        await markConversationRead(activeConversationId);
        await loadMessages(activeConversationId);
      } catch (error) {
        console.error('Error loading messages:', error.message);
      }
    };

    load();

    const channel = supabase
      .channel(`chat-${activeConversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${activeConversationId}`,
        },
        () => {
          load();
        }
      )
      .subscribe((status) => {
        console.log('Chat realtime status:', status);
      });

    return () => {
      supabase.removeChannel(channel);
    };
  }, [activeConversationId]);

  // Enviar mensagem
  const send = async () => {
    if (!text.trim() || sending) return;

    const message = text.trim();

    try {
      setSending(true);

      const result = await sendMessage(
        activeConversationId,
        message,
        eventId
      );

      if (!activeConversationId) {
        const newConversationId =
          result?.conversation_id || result?.conversationId;

        if (!newConversationId) {
          throw new Error(
            'The message was sent, but the conversation ID could not be retrieved.'
          );
        }

        setActiveConversationId(newConversationId);

        navigation.setParams({
          conversationId: newConversationId,
        });
      }

      setText('');
    } catch (error) {
      showFeedback({
        title: 'Error sending message',
        message: error.message,
        variant: 'danger',
      });
    } finally {
      setSending(false);
    }
  };

  if (!event) {
    return (
      <View style={styles.container}>
        <Text style={styles.empty}>Event not found.</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior="padding"
      keyboardVerticalOffset={headerHeight}
    >
      <Pressable
        style={({ pressed }) => [styles.header, pressed && styles.headerPressed]}
        onPress={() => navigation.navigate('EventDetail', { id: event.id })}
        accessibilityRole="button"
        accessibilityLabel={`Open event ${event.title}`}
      >
        <Avatar name={otherName || event.host} size={40} />
        <View style={{ marginLeft: 8, flex: 1 }}>
          <Text style={styles.title}>{otherName || event.host}</Text>
          <Text style={styles.sub} numberOfLines={1}>
            About {event.title} · {event.short}
          </Text>
          <Text style={styles.viewEvent}>View event details</Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>

      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={{ padding: 16 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onContentSizeChange={() =>
          listRef.current?.scrollToEnd({ animated: true })
        }
        ListEmptyComponent={
          <Text style={styles.empty}>
            No messages yet. Ask {event.host} anything about the event.
          </Text>
        }
        renderItem={({ item }) => {
          const mine = item.from === 'me';

          return (
            <View
              style={[
                styles.msgWrap,
                mine && { alignItems: 'flex-end' },
              ]}
            >
              {!mine && (
                <Text style={styles.from}>{otherName || event.host}</Text>
              )}

              <View
                style={[
                  styles.bubble,
                  mine ? styles.mine : styles.theirs,
                ]}
              >
                <Text style={{ color: mine ? '#fff' : colors.text }}>
                  {item.text}
                </Text>
              </View>

              <Text style={styles.time}>{item.time}</Text>
            </View>
          );
        }}
      />

      <View
        style={[
          styles.inputRow,
          {
            paddingBottom: keyboardVisible
              ? 10
              : Math.max(10, insets.bottom),
          },
        ]}
      >
        <TextInput
          style={styles.input}
          value={text}
          onChangeText={setText}
          placeholder="Write a message"
          placeholderTextColor={colors.muted}
          onSubmitEditing={send}
          editable={!sending}
          returnKeyType="send"
          blurOnSubmit={false}
        />

        <Pressable
          onPress={send}
          disabled={sending || !text.trim()}
          style={styles.send}
          accessibilityLabel="Send message"
          accessibilityRole="button"
        >
          <Ionicons name="send" size={18} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#fff',
    padding: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerPressed: { backgroundColor: '#F9FAFB' },
  title: { fontWeight: '700', color: colors.text },
  sub: { color: colors.muted, fontSize: 12 },
  viewEvent: {
    color: colors.green,
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  empty: { textAlign: 'center', color: colors.muted, marginTop: 24 },
  msgWrap: { marginBottom: 12, alignItems: 'flex-start' },
  from: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    marginBottom: 2,
  },
  bubble: { maxWidth: '80%', borderRadius: 16, padding: 12 },
  mine: { backgroundColor: colors.greenLight },
  theirs: { backgroundColor: '#fff' },
  time: { fontSize: 11, color: colors.muted, marginTop: 2 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 10,
    backgroundColor: '#fff',
  },
  input: {
    flex: 1,
    backgroundColor: colors.input,
    borderRadius: radii.pill,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  send: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.orange,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
});